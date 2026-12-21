import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'

if (!process.env.DSH_TITLE_LIB) {
  throw new Error('Set DSH_TITLE_LIB to the patched dsh-auto-title/lib directory')
}
const libDir = path.resolve(process.env.DSH_TITLE_LIB)
const policy = await import(pathToFileURL(path.join(libDir, 'title-policy.js')).href)
const format = await import(pathToFileURL(path.join(libDir, 'title-format.js')).href)

const vocabulary = format.buildVocabulary({
  domains: [{ key: 'dsh-lab', label: 'DSH Lab', scope: 'Рабочее пространство DSH' }],
})
const typeVocabulary = format.buildTypeVocabulary('universal')
const base = { vocabulary, typeVocabulary }

function validate(raw, options = {}) {
  const parsed = policy.parsePolicyAnswer(raw, vocabulary, typeVocabulary)
  const decision = policy.validatePolicyTitle(parsed.title, { ...base, ...options })
  return { parsed, decision }
}

test('prompt keeps custom instructions and appends Russian rules and projects', () => {
  const system = policy.buildPolicySystemPrompt('Пользовательское правило: краткость.', vocabulary)
  assert.match(system, /Пользовательское правило: краткость\./)
  assert.match(system, /английские технические термины/i)
  assert.match(system, /китайских иероглифов/i)
  assert.match(system, /25–40/)
  assert.match(system, /50/)
  assert.match(system, /- DSH Lab/)
  assert.match(system, /ABC-123/)
  assert.match(system, /Проверка подписи/)
})

test('parser produces the main form and keeps English technical terms', () => {
  const { parsed, decision } = validate('DSH Lab — Подпись таймера DeepClear в app.asar')
  assert.equal(parsed.object, 'dsh-lab')
  assert.equal(parsed.title, 'DSH Lab — Подпись таймера DeepClear в app.asar')
  assert.equal(decision.ok, true)
  assert.equal(decision.action, 'accept')
})

test('parser accepts pipe format, strips type field, and normalizes dash', () => {
  const pipe = policy.parsePolicyAnswer('DSH Lab | review | Подпись таймера DeepClear', vocabulary, typeVocabulary)
  assert.equal(pipe.title, 'DSH Lab — Подпись таймера DeepClear')
  const dash = policy.parsePolicyAnswer('"DSH Lab - Подпись таймера DeepClear."', vocabulary, typeVocabulary)
  assert.equal(dash.title, 'DSH Lab — Подпись таймера DeepClear')
  const noProject = policy.parsePolicyAnswer('Подпись таймера DeepClear', vocabulary, typeVocabulary)
  assert.equal(noProject.title, 'Подпись таймера DeepClear')
  assert.equal(noProject.object, undefined)
})

test('parser drops a repeated project echo at the start of the summary', () => {
  const parsed = policy.parsePolicyAnswer('DSH Lab — DSH Lab: Подпись таймера', vocabulary, typeVocabulary)
  assert.equal(parsed.title, 'DSH Lab — Подпись таймера')
})

test('CJK in any position is rejected before saving', () => {
  for (const raw of [
    'DSH Lab — 修复 подписи таймера',
    'DSH Lab — Подпись таймера 中文',
    'DSH Lab — タイマー подписи',
    'DSH Lab — Подпись таймера ㅋ',
  ]) {
    const { decision } = validate(raw)
    assert.equal(decision.ok, false, raw)
    assert.equal(decision.action, 'retry', raw)
    assert.equal(decision.code, 'CJK', raw)
  }
})

test('title length is bounded by 50 characters and 120 UTF-8 bytes', () => {
  const atLimit = 'Д'.repeat(50)
  assert.equal(validate(atLimit).decision.ok, true)
  const over = 'Д'.repeat(51)
  assert.equal(validate(over).decision.code, 'TOO_LONG')
  assert.equal(validate(over).decision.action, 'retry')
})

test('natural informative titles beginning with service-like words are accepted', () => {
  for (const raw of [
    'DSH Lab — Проверка подписи таймера',
    'DSH Lab — Исправление подписи таймера',
    'DSH Lab — Анализ логов DeepClear',
    'DSH Lab — Обзор подписи таймера',
  ]) {
    const { decision } = validate(raw)
    assert.equal(decision.ok, true, raw)
  }
})

test('a bare service category without a meaningful subject is rejected', () => {
  for (const raw of [
    'DSH Lab — Проверка',
    'DSH Lab — Анализ',
    'DSH Lab — Исправление задачи',
    'DSH Lab — Проверка ABC-123',
    'DSH Lab — Обзор и анализ',
  ]) {
    const { decision } = validate(raw)
    assert.equal(decision.ok, false, raw)
    assert.equal(decision.code, 'CATEGORY', raw)
  }
})

test('a model answer without Cyrillic is rejected as non-Russian', () => {
  const { decision } = validate('DSH Lab — Timer signature fix')
  assert.equal(decision.code, 'NOT_RUSSIAN')
  assert.equal(decision.action, 'retry')
})

test('task identifiers are preserved exactly and truncation/case drift is rejected', () => {
  const currentTitle = 'DSH Lab — Подпись таймера ABC-123'
  const latestText = 'ABC-123 принят. Проверь подпись таймера.'
  const missing = validate('DSH Lab — Подпись таймера', { currentTitle, currentSourceKind: 'provider', latestText })
  assert.equal(missing.decision.code, 'ID_LOST')
  assert.equal(missing.decision.action, 'retry')

  const truncated = validate('DSH Lab — Правка ABC-12', { currentTitle, currentSourceKind: 'provider', latestText })
  assert.equal(truncated.decision.code, 'ID_DISTORTED')
  assert.equal(truncated.decision.action, 'retry')

  const caseDrift = validate('DSH Lab — Правка abc-123', { currentTitle, currentSourceKind: 'provider', latestText })
  assert.equal(caseDrift.decision.code, 'ID_DISTORTED')

  const firstPrompt = validate('DSH Lab — Правка политики названий', { latestText: 'Нужно решить ABC-124.' })
  assert.equal(firstPrompt.decision.code, 'ID_MISSING')
  assert.equal(firstPrompt.decision.action, 'retry')

  const kept = validate('DSH Lab — Подпись таймера ABC-123', { currentTitle, currentSourceKind: 'provider', latestText })
  assert.equal(kept.decision.action, 'skip')
  assert.equal(kept.decision.code, 'UNCHANGED')
})

test('a new task ID allows replacing the current title and keeping the new ID', () => {
  const currentTitle = 'DSH Lab — Подпись таймера ABC-123'
  const latestText = 'ABC-123 принят. Переходим к ABC-124.'
  const { decision } = validate('DSH Lab — Политика названий ABC-124', {
    currentTitle,
    currentSourceKind: 'provider',
    latestText,
  })
  assert.equal(decision.ok, true)
  assert.equal(decision.code, 'NEW_TASK_ID')
})

test('current meaningful provider title is protected from cosmetic renames', () => {
  const currentTitle = 'DSH Lab — Подпись таймера DeepClear'
  const latestText = 'Продолжай, всё верно.'
  const rephrase = validate('DSH Lab — Правка подписи таймера DeepClear', {
    currentTitle,
    currentSourceKind: 'provider',
    latestText,
  })
  assert.equal(rephrase.decision.ok, false)
  assert.equal(rephrase.decision.action, 'skip')
  assert.equal(rephrase.decision.code, 'SAME_TASK')

  const punctuation = validate('DSH Lab — Подпись таймера DeepClear.', {
    currentTitle,
    currentSourceKind: 'provider',
    latestText: 'Спасибо.',
  })
  assert.equal(punctuation.decision.action, 'skip')
  assert.equal(punctuation.decision.code, 'UNCHANGED')

  const noMarker = validate('DSH Lab — Настройка автозаголовков', {
    currentTitle,
    currentSourceKind: 'provider',
    latestText: 'Теперь давай займёмся автозаголовками.',
  })
  assert.equal(noMarker.decision.action, 'skip')
  assert.equal(noMarker.decision.code, 'SAME_TASK')
})

test('explicit transition to a new task permits a substantive rename', () => {
  const currentTitle = 'DSH Lab — Подпись таймера DeepClear'
  const latestText = 'Переходим к настройке автозаголовков.'
  const { decision } = validate('DSH Lab — Настройка автозаголовков', {
    currentTitle,
    currentSourceKind: 'provider',
    latestText,
  })
  assert.equal(decision.ok, true)
  assert.equal(decision.code, 'NEW_TASK')
})

test('pre-generation check skips the model when no rename signal exists', () => {
  const currentTitle = 'DSH Lab — Подпись таймера ABC-123'
  const baseOptions = { currentTitle, currentSourceKind: 'provider' }
  assert.equal(policy.shouldRequestTitle({ ...baseOptions, latestText: 'Продолжай, всё верно.' }), false)
  assert.equal(policy.shouldRequestTitle({ ...baseOptions, latestText: 'ABC-123 принят. Уточни детали.' }), false)
  assert.equal(policy.shouldRequestTitle({ ...baseOptions, latestText: 'Переходим к ABC-124.' }), true)
  assert.equal(policy.shouldRequestTitle({ ...baseOptions, latestText: 'Переходим к настройке автозаголовков.' }), true)
  assert.equal(policy.shouldRequestTitle({ currentTitle: 'DSH Lab — 修复 таймера', currentSourceKind: 'provider', latestText: 'Продолжай.' }), true)
  assert.equal(policy.shouldRequestTitle({ currentTitle: 'DSH Lab — Подпись таймера', currentSourceKind: 'fallback', latestText: 'Продолжай.' }), true)
  assert.equal(policy.shouldRequestTitle({ currentTitle, currentSourceKind: 'user', latestText: 'Переходим к ABC-124.' }), false)
})

test('legacy non-policy provider titles are repaired on next generation', () => {
  for (const currentTitle of [
    'DSH Lab | fix | Таймер',
    'DSH Lab — 修复 таймера',
    'DSH Lab — Проверка',
  ]) {
    const { decision } = validate('DSH Lab — Подпись таймера DeepClear', {
      currentTitle,
      currentSourceKind: 'provider',
      latestText: 'Продолжай.',
    })
    assert.equal(decision.ok, true, currentTitle)
    assert.equal(decision.code, 'REPAIR_LEGACY', currentTitle)
  }
})

test('fallback title is always replaceable without rename protection', () => {
  const { decision } = validate('DSH Lab — Подпись таймера DeepClear', {
    currentTitle: 'Подпись таймера DeepClear',
    currentSourceKind: 'fallback',
    latestText: 'Продолжай.',
  })
  assert.equal(decision.ok, true)
  assert.equal(decision.code, 'ACCEPT')
})

test('requestPolicyTitle retries at most once and includes actionable feedback', async () => {
  const answers = ['DSH Lab — 修复 подписи таймера', 'DSH Lab — Подпись таймера DeepClear']
  const systems = []
  let calls = 0
  const outcome = await policy.requestPolicyTitle({
    system: 'SYS',
    framedInput: 'вход',
    callModel: (system) => {
      systems.push(system)
      calls += 1
      return answers[calls - 1]
    },
    evaluate: (raw) => {
      const parsed = policy.parsePolicyAnswer(raw, vocabulary, typeVocabulary)
      return { ...policy.validatePolicyTitle(parsed.title, { ...base }), parsed }
    },
  })
  assert.equal(calls, 2)
  assert.equal(outcome.attempts, 2)
  assert.equal(outcome.decision.ok, true)
  assert.match(systems[1], /^SYS/)
  assert.match(systems[1], /CJK/)
  assert.match(systems[1], /ИСПРАВЬ ОТВЕТ/)
})

test('a second invalid answer is not accepted and consumes at most two calls', async () => {
  let calls = 0
  const outcome = await policy.requestPolicyTitle({
    system: 'SYS',
    framedInput: 'вход',
    callModel: () => {
      calls += 1
      return 'DSH Lab — 修复 подписи таймера'
    },
    evaluate: (raw) => {
      const parsed = policy.parsePolicyAnswer(raw, vocabulary, typeVocabulary)
      return { ...policy.validatePolicyTitle(parsed.title, { ...base }), parsed }
    },
  })
  assert.equal(calls, 2)
  assert.equal(outcome.decision.ok, false)
  assert.equal(outcome.decision.action, 'retry')
})

test('policy skip keeps the title without a second model call', async () => {
  const currentTitle = 'DSH Lab — Подпись таймера DeepClear'
  let calls = 0
  const outcome = await policy.requestPolicyTitle({
    system: 'SYS',
    framedInput: 'вход',
    callModel: () => {
      calls += 1
      return 'DSH Lab — Правка подписи таймера DeepClear'
    },
    evaluate: (raw) => {
      const parsed = policy.parsePolicyAnswer(raw, vocabulary, typeVocabulary)
      return {
        ...policy.validatePolicyTitle(parsed.title, {
          ...base,
          currentTitle,
          currentSourceKind: 'provider',
          latestText: 'Продолжай.',
        }),
        parsed,
      }
    },
  })
  assert.equal(calls, 1)
  assert.equal(outcome.decision.action, 'skip')
  assert.equal(outcome.decision.code, 'SAME_TASK')
})
