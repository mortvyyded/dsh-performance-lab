/**
 * PTC accounting: what a `run_code` container actually did inside.
 *
 * A PTC step is one model tool call (`run_code`) whose body issues more tool
 * calls. The log records the container as `tool/call` -> `tool/result` and each
 * inner call as a pair of events:
 *   tool/ptc-dispatch-start  { rootCallId, parentCallId, subCallId, name, arguments }
 *   tool/ptc-dispatch        { ...same..., isError, content[] }
 *
 * Rules this module enforces so the numbers can be added up correctly:
 *   - the container is NOT counted as a useful leaf operation;
 *   - container time and leaf time are reported separately and never summed
 *     (they run in the same wall clock);
 *   - `leafToolSumMs` counts a leaf once per call, `leafUnionMs` counts parallel
 *     leaves once, so parallel work is visible instead of doubling;
 *   - a dispatch-start without a matching dispatch is "unfinished", never timed;
 *   - Native/PTC is decided by the presence of these events, not by a preset name.
 */
import { unionMs } from "../measure.mjs";

const RUN_CODE = /^(run_code|cua_run_code)$/;

export function ptcOf(events) {
  const calls = new Map(); // callId -> { name, start, end, argsChars, isError }
  const starts = new Map(); // subCallId -> node
  const nodes = new Map(); // subCallId -> node
  let modelToolCalls = 0;
  let runCodeCalls = 0;
  let orphanDispatches = 0;

  for (const event of events) {
    const data = event.data ?? {};
    if (event.type === "tool/call") {
      modelToolCalls++;
      if (RUN_CODE.test(String(data.name ?? ""))) runCodeCalls++;
      calls.set(data.callId, {
        id: data.callId,
        name: String(data.name ?? ""),
        start: event.time,
        end: null,
        argsChars: String(data.arguments ?? "").length,
        isError: false,
      });
      continue;
    }
    if (event.type === "tool/result") {
      const id = data.toolCallId ?? data.message?.toolCallId ?? data.message?.source?.callId;
      const record = calls.get(id);
      if (record) {
        record.end = event.time;
        record.isError = Boolean(data.isError ?? data.message?.isError);
      }
      continue;
    }
    if (event.type === "tool/ptc-dispatch-start") {
      starts.set(data.subCallId, {
        id: data.subCallId,
        parentId: data.parentCallId ?? null,
        rootId: data.rootCallId ?? null,
        name: String(data.name ?? ""),
        start: event.time,
        argsChars: JSON.stringify(data.arguments ?? null).length,
        end: null,
        resultChars: 0,
        isError: false,
      });
      continue;
    }
    if (event.type === "tool/ptc-dispatch") {
      const started = starts.get(data.subCallId);
      if (!started) orphanDispatches++;
      nodes.set(data.subCallId, {
        id: data.subCallId,
        parentId: data.parentCallId ?? started?.parentId ?? null,
        rootId: data.rootCallId ?? started?.rootId ?? null,
        name: String(data.name ?? started?.name ?? ""),
        start: started?.start ?? event.time,
        end: event.time,
        argsChars: started?.argsChars ?? JSON.stringify(data.arguments ?? null).length,
        resultChars: (data.content ?? []).reduce((n, c) => n + String(c?.text ?? "").length, 0),
        isError: Boolean(data.isError),
      });
    }
  }

  const rootIds = new Set([...nodes.values()].map((n) => n.rootId).filter(Boolean));

  // Tree shape: depth counts how many node ancestors a call has inside the container.
  const children = new Map();
  for (const node of nodes.values()) {
    const key = node.parentId ?? "(root)";
    children.set(key, (children.get(key) ?? 0) + 1);
  }
  const depthOf = (node) => {
    let depth = 0;
    let cursor = node.parentId;
    const seen = new Set([node.id]);
    while (cursor && nodes.has(cursor) && !seen.has(cursor)) {
      seen.add(cursor);
      depth++;
      cursor = nodes.get(cursor).parentId;
    }
    return depth;
  };

  const depthHistogram = new Map();
  const byName = new Map();
  const leaves = [];
  const all = [];
  let errorNodes = 0;
  let unfinishedNodes = 0;
  for (const started of starts.values()) {
    if (!nodes.has(started.id)) unfinishedNodes++;
  }
  for (const node of nodes.values()) {
    if (!(node.end > node.start)) {
      if (nodes.has(node.id)) unfinishedNodes++;
      continue;
    }
    const depth = depthOf(node);
    depthHistogram.set(depth, (depthHistogram.get(depth) ?? 0) + 1);
    byName.set(node.name, (byName.get(node.name) ?? 0) + 1);
    all.push([node.start, node.end]);
    const isLeaf = !children.has(node.id);
    if (isLeaf) leaves.push([node.start, node.end]);
    if (node.isError) errorNodes++;
    if (node.end - node.start > 3_600_000) {
      // A span this long is a resumed session, not work: it is reported, not timed.
      unfinishedNodes++;
    }
  }

  // Parallel siblings: two inner calls of one parent that overlap in time.
  let parallelPairs = 0;
  const groups = new Map();
  for (const node of nodes.values()) {
    const key = node.parentId ?? "(root)";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(node);
  }
  for (const list of groups.values()) {
    const ordered = list.filter((n) => n.end > n.start).sort((a, b) => a.start - b.start);
    for (let i = 0; i < ordered.length; i++) {
      for (let j = i + 1; j < ordered.length; j++) {
        if (ordered[j].start < ordered[i].end) parallelPairs++;
        else break;
      }
    }
  }

  // A container is either a call with a known container name or, more reliably,
  // the `rootCallId` the dispatches point at: the computer-use executor names its
  // container `cua_run_code`, so a name list alone would miss those sessions.
  const containerSpans = [];
  const containerNames = new Map();
  let containerUnfinished = 0;
  let runCodeErrors = 0;
  for (const call of calls.values()) {
    const byName = RUN_CODE.test(call.name);
    if (!byName && !rootIds.has(call.id)) continue;
    containerNames.set(call.name, (containerNames.get(call.name) ?? 0) + 1);
    if (typeof call.end === "number" && call.end > call.start) containerSpans.push([call.start, call.end]);
    else containerUnfinished++;
    if (call.isError) runCodeErrors++;
  }
  const containerCalls = [...containerNames.values()].reduce((n, c) => n + c, 0);

  const leafLeafMs = leaves.reduce((n, [a, b]) => n + (b - a), 0);
  const nodeSumMs = all.reduce((n, [a, b]) => n + (b - a), 0);
  const executor = nodes.size > 0 ? "ptc" : runCodeCalls > 0 ? "ptc-unreported" : "native";

  return {
    executor,
    executorSource: "observed (tool/ptc-* events); the preset name is never used",
    modelToolCalls,
    runCodeCalls: containerCalls,
    containerNames: [...containerNames].map(([name, calls]) => ({ name, calls })).sort((a, b) => b.calls - a.calls),
    containerMs: containerSpans.reduce((n, [a, b]) => n + (b - a), 0),
    containerUnionMs: unionMs(containerSpans),
    containerUnfinished,
    containerErrors: runCodeErrors,
    nestedToolCalls: nodes.size,
    leafToolCalls: leaves.length,
    depths: [...depthHistogram.entries()].sort((a, b) => a[0] - b[0]).map(([depth, count]) => ({ depth, count })),
    maxDepth: depthHistogram.size ? Math.max(...depthHistogram.keys()) : 0,
    leafToolSumMs: leafLeafMs,
    leafUnionMs: unionMs(leaves),
    nodeSumMs,
    nodeUnionMs: unionMs(all),
    parallelPairs,
    errors: errorNodes,
    unfinished: unfinishedNodes + orphanDispatches,
    orphanDispatches,
    byName: Object.fromEntries([...byName.entries()].sort((a, b) => b[1] - a[1])),
    argsChars: [...nodes.values()].reduce((n, x) => n + x.argsChars, 0),
    resultChars: [...nodes.values()].reduce((n, x) => n + x.resultChars, 0),
    additivity: "containerMs and leaf*Ms are the same wall clock; never sum them",
  };
}


