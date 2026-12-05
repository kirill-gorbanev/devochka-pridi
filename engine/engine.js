// Движок недели: часы, независимые события, законы призыва, проверка ответа мастера.
// Чистые функции без sdk — тестируются локально (test/novel-engine.test.ts).
import { SLOTS, TURNS_PER_SLOT, LAST_DAY, PLACES, PEOPLE, MEMORIES, EVENTS, IDLE, GO, AMBIENT, HINTS, NIGHT, NIGHT_AFFINITY } from "./world.js?v=7f214efc";

export const GIRLS = Object.keys(PEOPLE).filter((k) => PEOPLE[k].girl);
export const LOG = 40; // сколько строк истории хранит сохранение (мастеру уходят последние 12)
const at = (s) => s.day * 10 + s.slot;

export function newState() {
	return { day: 1, slot: 0, turns: 0, place: "комната", present: [], met: [], affinity: Object.fromEntries(GIRLS.map((g) => [g, 0])),
		fired: [], lost: [], log: [], ended: false };
}

// формула призыва в речи игрока → признак или null
export function summonTrait(text) {
	const m = String(text).match(/девочк\S*[\s,-]+(.+?)[\s,]+приди/i);
	return m ? m[1].trim() : null;
}

function loseMemory(s) {
	const m = MEMORIES[s.lost.length];
	if (m) s.lost.push(m);
	return m;
}

function apply(s, ev) {
	s.fired.push(ev.id);
	if (ev.place) s.place = ev.place;
	for (const p of ev.enter ?? []) { if (!s.present.includes(p)) s.present.push(p); if (!s.met.includes(p)) s.met.push(p); }
	for (const p of ev.leave ?? []) s.present = s.present.filter((x) => x !== p);
	const lost = ev.summon ? loseMemory(s) : null;
	if (ev.end) s.ended = true;
	return { id: ev.id, text: ev.text, lost };
}

// Ход игрока: записать речь, сдвинуть часы, сработать призыв и события. → { state, events: [{id, text, lost}] }
export function step(prev, input) {
	const s = structuredClone(prev), events = [];
	if (s.ended) return { state: s, events };
	const text = String(input ?? "").trim().slice(0, 500);
	if (text) s.log.push({ who: "тимур", text });
	const act = { moved: null, slept: false, restless: false };

	// закон призыва: формула работает всегда, и всегда берёт цену
	const trait = text && summonTrait(text);
	if (trait) {
		const girl = GIRLS.find((g) => PEOPLE[g].trait.test(trait));
		if (girl && !s.met.includes(girl)) {
			const ev = EVENTS.find((e) => e.id === girl);
			events.push(apply(s, { ...ev, place: s.place, text: `Воздух рвётся, как мокрая ткань. Ты сказал это вслух — и теперь перед тобой ${PEOPLE[girl].name}.` }));
		} else if (!girl) {
			events.push({ id: "пустой_призыв", text: "Воздух дрогнул и опал. Никто не пришёл. Только в голове стало чуть пустее.", lost: loseMemory(s) });
		}
	}

	// действия, которые мир исполняет сам: сон сдвигает время, шаг переносит в другое место
	// спать — только вечером и ночью: днём сон не перематывает неделю
	if (text && !trait && /спать|сплю|усн|засн|вздремн|лечь|прилечь/i.test(text) && s.slot < 2) {
		act.restless = true;
	} else if (text && !trait && /спать|сплю|усн|засн|вздремн|лечь|прилечь/i.test(text)) {
		act.slept = true; s.place = "спальня"; s.turns = TURNS_PER_SLOT - 1;
	} else if (text && !trait) {
		const to = Object.keys(GO).find((p) => p !== s.place && GO[p].word.test(text));
		if (to) { s.place = to; act.moved = to; }
	}
	// часы
	if (text && ++s.turns >= TURNS_PER_SLOT) {
		s.turns = 0;
		if (++s.slot >= SLOTS.length) { s.slot = 0; s.day++; }
	}
	// независимые события — по часам, без спроса
	for (const ev of EVENTS) {
		if (s.ended || s.fired.includes(ev.id) || ev.day * 10 + ev.slot > at(s)) continue;
		if (ev.need && !ev.need.every((p) => s.present.includes(p))) { s.fired.push(ev.id); continue; }
		events.push(apply(s, ev));
	}
	// ночь с той, кто стала ближе всех — одна за ночь, каждая один раз; дальше — в приватке
	if (!s.ended && s.slot === 3) {
		const g = GIRLS.filter((x) => s.present.includes(x) && s.affinity[x] >= NIGHT_AFFINITY && !s.fired.includes(`ночь_${x}`))
			.sort((a, b) => s.affinity[b] - s.affinity[a])[0];
		if (g) { s.fired.push(`ночь_${g}`); s.place = "спальня"; events.push({ id: `ночь_${g}`, text: NIGHT[g], lost: null, private: true }); }
	}
	if (s.day > LAST_DAY) s.ended = true;
	for (const e of events) s.log.push({ who: "событие", text: e.text });
	s.log = s.log.slice(-LOG);
	return { state: s, events, act };
}

// два описания — одно и то же, если больше половины значимых слов общие
const words = (t) => new Set(String(t).toLowerCase().match(/[а-яёa-z]{4,}/g) ?? []);
export function alike(a, b) {
	const x = words(a), y = words(b);
	if (x.size < 4 || y.size < 4) return false;
	let n = 0; for (const w of x) if (y.has(w)) n++;
	return n / Math.min(x.size, y.size) > 0.6;
}

// Ответ мастера (ИИ) → только то, что не нарушает мир: говорят присутствующие, места из списка, симпатия по чуть-чуть.
export function applyMaster(prev, out) {
	const s = structuredClone(prev);
	const o = out && typeof out === "object" ? out : {};
	let narration = typeof o.narration === "string" ? o.narration.slice(0, 900) : "";
	// мастер повторил своё прошлое описание — оно не показывается второй раз
	if (s.log.filter((l) => l.who === "мастер").slice(-3).some((l) => alike(l.text, narration))) narration = "";
	const lines = (Array.isArray(o.lines) ? o.lines : [])
		.filter((l) => l && s.present.includes(String(l.who).toLowerCase()) && typeof l.text === "string")
		.slice(0, 4).map((l) => ({ who: String(l.who).toLowerCase(), text: l.text.slice(0, 400) }))
		// реплика, которую этот персонаж только что говорил, второй раз не звучит
		.filter((l) => !s.log.slice(-8).some((p) => p.who === l.who && (p.text === l.text || alike(p.text, l.text))));
	for (const [g, d] of Object.entries(o.affinity ?? {})) {
		const k = g.toLowerCase();
		if (k in s.affinity && s.met.includes(k) && Number.isFinite(+d)) s.affinity[k] += Math.max(-2, Math.min(2, Math.round(+d)));
	}
	if (typeof o.place === "string" && o.place.toLowerCase() in PLACES) s.place = o.place.toLowerCase();
	const choices = (Array.isArray(o.choices) ? o.choices : []).filter((c) => typeof c === "string" && c.trim()).slice(0, 3).map((c) => c.slice(0, 80));
	if (narration) s.log.push({ who: "мастер", text: narration });
	for (const l of lines) s.log.push(l);
	s.log = s.log.slice(-LOG);
	// порог близости: дальше — в приватке; только когда рядом девушка
	const priv = o.private === true && s.present.some((p) => PEOPLE[p].girl);
	return { state: s, narration, lines, choices, private: priv };
}

// без ИИ: события идут, герой говорит, мир молчит — но неделя всё равно проживается
export function choicesFor(s) {
	if (s.ended) return [];
	const near = s.present.filter((p) => PEOPLE[p].girl);
	const talk = near.length ? [`Поговорить с ${PEOPLE[near[(s.day + s.slot + s.turns) % near.length]].with}`] : ["Осмотреться"];
	const ways = ["кухня", "балкон", "комната", "спальня", "крыша"].filter((p) => p !== s.place);
	const go = GO[ways[(s.day + s.slot) % ways.length]].to;
	return [...talk, go, s.slot >= 2 ? "Лечь спать" : GO[ways[(s.day + s.slot + 1) % ways.length]].to];
}

// без ИИ: мир исполняет действие и отвечает местом, временем или голосом того, кто рядом
export function fallback(s, input = "", quiet = false, act = {}) {
	const choices = choicesFor(s);
	if (!input || s.ended) return { narration: "", lines: [], choices };
	if (act.restless) return { narration: "Спать не хочется: за окном белый день, а в голове слишком шумно.", lines: [], choices };
	if (act.slept) return { narration: quiet ? "" : s.slot === 0 ? "Ты засыпаешь — и утро приходит слишком быстро." : "Ты ложишься. Сон не идёт, только тени ползут по потолку.", lines: [], choices };
	if (quiet) return { narration: "", lines: [], choices };
	const n = s.day * 7 + s.slot * 3 + s.turns;
	const amb = AMBIENT[s.place] ?? [];
	if (act.moved) return { narration: `${GO[act.moved].at}. ${amb[n % amb.length] ?? PLACES[act.moved]}`, lines: [], choices };
	if (/осмотр|огляд/i.test(input)) return { narration: `Ты осматриваешься: ${PLACES[s.place]}.`, lines: [], choices };
	const who = s.present.length ? s.present[n % s.present.length] : null;
	if (who && IDLE[who]) return { narration: IDLE[who][n % IDLE[who].length], lines: [], choices };
	// один: день 1 — мир наводит на формулу, дальше — живёт своими звуками
	const pool = s.met.length === 0 ? [...amb, ...HINTS] : amb;
	return { narration: pool[n % pool.length] ?? "Тишина.", lines: [], choices };
}

export const clock = (s) => `День ${Math.min(s.day, LAST_DAY)} · ${SLOTS[s.slot]}`;
export const leader = (s) => GIRLS.filter((g) => s.met.includes(g)).sort((a, b) => s.affinity[b] - s.affinity[a])[0] ?? null;

// что видит экран
export function view(s) {
	return { clock: clock(s), place: s.place, present: s.present.map((p) => PEOPLE[p].name), lost: s.lost, ended: s.ended,
		leader: s.ended && leader(s) ? PEOPLE[leader(s)].name : null };
}
