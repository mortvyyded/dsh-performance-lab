# 02 — Reasoning effort: what it actually controls

**Question.** Is reasoning effort a usable knob — does it change the time a turn takes,
its quality, or both?

**Status.** The control mechanism is **functionally confirmed**. A speed/quality
difference between High and Low was **measured on one controlled series** (three tasks,
High n = 3, Low n = 2 per task) and is reported below with its sample sizes. It is a
six-to-nine-run signal on one model, **not** a calibrated curve, and Off was never
measured in a controlled way.

## What was confirmed about the mechanism

- Effort is a per-session (and per-delegation) setting: 72 `high`, 12 `low`, 3 `off`
  descriptors were observed across 87 delegations.
- A session started without an explicit effort inherits the profile default. In the
  reference profile that default was `low`, so runs that were believed to be High were
  not, until the header was checked. That is a configuration fact, not a defect.
- An explicit effort changes what the provider is told and how much reasoning the log
  contains: on the same task, reasoning block time at Low was 25–30 % below High.

## The controlled series (this is the only effort comparison reported)

Frozen prompts, same source state, same model (`deepseek-flash`), same preset, same tool
surface (113 tools), same limits. Ordering A → B → D in each arm; arms not simultaneous
(High 16:50–17:06, Low 17:42–17:50), so cache state differed between arms.

| task | effort | n | gross s (median) | reasoning s | output tok | quality |
|---|---|---|---|---|---|---|
| A — extract known facts from the code | High | 3 | 81.9 | 38.5 | 14 294 | 10/10, 10/10, 10/10 |
| A | Low | 2 | 64.3 | 28.9 | 8 961 | 10/10, 10/10 |
| B — technical review with a verdict | High | 3 | 116.6 | 86.2 | 22 405 | 9, 9, 8.5 |
| B | Low | 2 | 96.3 | 61.8 | 14 765 | 8, 7 |
| D — reconstruct project context | High | 3 | 107.7 | 56.6 | 17 716 | 10/10, 10/10, 10/10 |
| D | Low | 2 | 83.0 | 39.5 | 13 423 | 10/10, 10/10 |

Medians of Low against High: gross −21 % (A), −17 % (B), −23 % (D); output tokens −37 %,
−34 %, −24 %; reasoning time −25 %, −28 %, −30 %.

**Spread.** Inside Low the two runs of the same task differed by 1.74× on A (46.9 against
81.7 s) and D (60.5 against 105.4 s), and by 1.09× on B. With n = 2 that spread is the
same size as the effect on A and D, so a single future run may show no gain at all.

**Quality.** On A and D the Low answers were indistinguishable in substance from High. On
B, Low lost one mandatory item (Low never raised the accepted residual, and graded the
two High-class findings as "contract risk"), which is exactly the item a review exists to
produce. A review that trades severity for 17 % of time is a worse review, and the note
says so instead of quoting the 17 %.

**Off — single-run probes, not a comparison.** One earlier round of the speed work ran a
three-mode grid and stopped after the first cell, which left three unbalanced probes on a
much smaller, mechanical task set (T1–T3). They are reported here as what they are: one run
per cell, different tasks per row, no repetition, no pairing, and therefore no effect size
that can be quoted as a percentage of anything general.

| probe | modes compared | gross, s | output tokens | steps | outcome |
|---|---|---|---|---|---|
| T1 — find a value in one file | low → off | 24.3 → 17.4 | 2 850 → 1 184 | — | both passed |
| T2 — same, different question | off → low | 12.8 → 14.9 | — | — | both passed |
| T3 — small multi-step fix | high / off / low | 87.0 / 72.5 / 45.5 | — | 18 / 17 / 12 | all passed |

Read against each other they point in opposite directions (T1 faster at Off, T2 slower at
Off), which is precisely what one run per cell produces. The 27-cell grid that would have
made Off a measured level (three tasks × three repetitions per level) was designed and
abandoned after three cells; **no controlled Off measurement exists**, and Off is not part
of the High/Low table above. The three `off` descriptors seen in history are delegation
settings, not experiments.

## What must not be mixed in

The executor comparison ([03](03-executors-native-vs-ptc.md)) also contains Low runs, by
accident of configuration, and the main series contains a four-run High pilot. Neither is
part of this study: different arms, different prompts, n = 1 or n = 2 with no pairing, and
in the executor case a different tool surface. Mixing them would produce a bigger sample
that means nothing. Random Low runs observed elsewhere are not evidence about effort.

## What remains unmeasured

- Wall-clock per task at three effort levels with five or more repetitions, interleaved.
- Quality with more than one grader; the scores above come from one rubric, applied by one
  grader, and the rubric itself was corrected once (see the errata in the evidence).
- Reasoning tokens: not logged, so effort can be described in seconds and characters only.
- Any effect on a different model or a cold cache. All runs shared a warm account cache,
  and one outlier (89.9 % cache hit) is a cache artefact, not an effort effect.

## Reproducing

Any effort study needs a task set whose answers can be graded without judgement (see
[`benchmarks/`](../benchmarks/README.md)), at least five repetitions per cell, and an
order that does not confound the arm with the task. The meter gives the time side
(`ab` with `--quality`); a second grader gives the other side. Neither is in this
repository as data: the original tasks were private work.

---

Licence: CC BY 4.0 — see [LICENSE-DOCS](../LICENSE-DOCS).
