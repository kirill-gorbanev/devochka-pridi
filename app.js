// Экран новеллы: лента истории, варианты, свободная речь.
// На облаке Telegram (*.tgcloud.ai) ходы идут через Serverless. На любом другом хостинге (GitHub Pages, локально) — движок
// прямо в браузере, ИИ-мастер — через Cloudflare Worker (MASTER); сохранение — на устройстве и в облаке Telegram у игрока.
const tg = window.Telegram?.WebApp;
const inTelegram = Boolean(tg?.initData);
const $ = (id) => document.getElementById(id);
const CHANNEL = "https://t.me/devochka_pridi";
const PRIVATE = "https://t.me/+tDH-j5eFEvAyZGYy"; // приватка 18+, платная ссылка-подписка 250 ⭐/мес
const MASTER = "https://devochka-pridi-master.devochka-pridi-master.workers.dev"; // адрес ИИ-мастера (Cloudflare Worker), пусто — новелла идёт без него
// версия 18+ для подписчиков приватки: та же новелла, открытая по ссылке …/play?startapp=18 — без рекламы, мастер откровеннее
const ADULT = tg?.initDataUnsafe?.start_param === "18" || new URLSearchParams(location.search).get("tgWebAppStartParam") === "18";
if (ADULT) document.title = "Девочка, приди · 18+";
if (inTelegram) { tg.ready(); tg.expand(); }

let call;
if (inTelegram && location.host.endsWith(".tgcloud.ai")) {
	call = (name, input) => new Promise((ok, fail) => tg.Serverless.call(name, input, (err, res) => (err ? fail(err) : ok(res))));
} else {
	// движок рядом со страницей (сборка сайта кладёт его в engine/) или из исходников при локальном просмотре
	const eng = await import("./engine/engine.js?v=a02e6a40").catch(() => import("../tgcloud/lib/engine.js"));
	const KEY = ADULT ? "week1_18" : "week1"; // у версии 18+ своя неделя
	const cloud = inTelegram && tg.isVersionAtLeast?.("6.9") ? tg.CloudStorage : null;
	const parse = (v) => { try { return v ? JSON.parse(v) : null; } catch { return null; } };
	const local = () => parse(localStorage.getItem(KEY));
	// дальше по неделе — то и берём; при равенстве — где история длиннее (на устройстве она полная, в облаке урезана)
	const ahead = (a, b) => !b ? a : !a ? b : [a.day - b.day, a.slot - b.slot, a.turns - b.turns, a.log.length - b.log.length].find((d) => d !== 0) >= 0 ? a : b;
	// облако Telegram отвечает не во всех клиентах (Desktop может молчать) — через 1,5 с берём сохранение с устройства
	const load = () => new Promise((ok) => {
		if (!cloud) return ok(local());
		const t = setTimeout(() => ok(local()), 1500);
		try { cloud.getItem(KEY, (err, v) => { clearTimeout(t); ok(ahead(local(), err ? null : parse(v))); }); }
		catch { clearTimeout(t); ok(local()); }
	});
	const save = (s) => {
		try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {}
		// у облака Telegram 4096 знаков на значение: история сокращается, пока не влезет
		let keep = { ...s }, json = JSON.stringify(keep);
		while (json.length > 4000 && keep.log.length) { keep = { ...keep, log: keep.log.slice(1) }; json = JSON.stringify(keep); }
		try { cloud?.setItem(KEY, json); } catch {}
	};
	// ИИ-мастер (Cloudflare Worker): только из Telegram — посредник проверяет подпись игрока
	const askMaster = async (state, events) => {
		if (!MASTER || !inTelegram) return null;
		try {
			const r = await fetch(MASTER, { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(25000),
				body: JSON.stringify({ initData: tg.initData, state, events, adult: ADULT }) });
			const j = await r.json();
			return j.out ?? (console.warn("мастер:", j.error), null);
		} catch (e) { console.warn("мастер недоступен:", e); return null; }
	};
	let st = null;
	const turn = async (text) => {
		const { state, events, act } = eng.step(st, text); st = state;
		const evBlocks = events.map((e) => ({ kind: "event", text: e.text, lost: e.lost, private: e.private }));
		const out = text ? await askMaster(st, events) : null;
		if (out) {
			const r = eng.applyMaster(st, out); st = r.state; save(st);
			return { blocks: [...evBlocks, ...(r.narration ? [{ kind: "narr", text: r.narration }] : []), ...r.lines.map((l) => ({ kind: "line", who: l.who, text: l.text }))],
				choices: st.ended ? [] : r.choices.length ? r.choices : eng.choicesFor(st), view: eng.view(st), private: r.private };
		}
		const fb = eng.fallback(st, text, events.length > 0, act);
		if (fb.narration) st.log.push({ who: "мастер", text: fb.narration });
		save(st);
		return { blocks: [...evBlocks, ...(fb.narration ? [{ kind: "narr", text: fb.narration }] : [])], choices: fb.choices, view: eng.view(st) };
	};
	const kindOf = (w) => (w === "тимур" ? "me" : w === "событие" ? "event" : w === "мастер" ? "narr" : "line");
	call = async (name, input) => {
		if (name === "turn") return turn(input.text);
		const old = input?.reset ? null : await load();
		if (!old) { st = eng.newState(); return turn(""); }
		st = old;
		return { blocks: st.log.map((l) => ({ kind: kindOf(l.who), who: l.who, text: l.text })), choices: eng.choicesFor(st), view: eng.view(st) };
	};
}

function add(kind, text, extra = {}) {
	const el = document.createElement("div");
	el.className = kind;
	if (kind === "line") { extra.who = extra.who[0].toUpperCase() + extra.who.slice(1); el.dataset.who = extra.who; el.innerHTML = "<b></b><span></span>"; el.querySelector("b").textContent = extra.who; el.querySelector("span").textContent = text; }
	else el.textContent = text;
	if (extra.lost) { const l = document.createElement("span"); l.className = "lost"; l.textContent = extra.lost; el.append(l); }
	if (extra.private && !ADULT) el.append(privateLink(extra.private === true ? "Эта ночь — в приватке 18+" : extra.private));
	$("story").append(el);
	el.scrollIntoView({ behavior: "smooth", block: "end" });
	return el;
}

function render(r) {
	if (r.private && r.blocks.length) r.blocks[r.blocks.length - 1].private ??= "Продолжение — в приватке 18+";
	for (const b of r.blocks) add(b.kind === "line" && b.who === "тимур" ? "me" : b.kind, b.text, b);
	$("clock").textContent = r.view.clock;
	$("place").textContent = [r.view.place, ...r.view.present].join(" · ");
	$("choices").replaceChildren(...r.choices.map((c) => { const b = document.createElement("button"); b.type = "button"; b.textContent = c; b.onclick = () => say(c); return b; }));
	if (r.view.ended) end(r.view);
}

// ссылка в приватку: внутри Telegram открывается как канал, не уводя из новеллы в браузер
function privateLink(text) {
	const a = document.createElement("a");
	a.className = "private"; a.href = PRIVATE; a.textContent = text;
	a.onclick = (e) => { if (inTelegram) { e.preventDefault(); tg.openTelegramLink(PRIVATE); } };
	return a;
}

function end(v) {
	$("say").hidden = true;
	const el = document.createElement("div");
	el.className = "end";
	el.innerHTML = `<h2>Конец главы 1</h2><p></p><a href="${CHANNEL}">Что дальше — в канале</a><button type="button">Прожить неделю заново</button>`;
	el.querySelector("p").textContent = v.leader ? `Ближе всех к тебе стала ${v.leader}.` : "Ты остался один.";
	el.querySelector("a").onclick = (e) => { if (inTelegram) { e.preventDefault(); tg.openTelegramLink(CHANNEL); } };
	el.querySelector("button").onclick = restart;
	if (!ADULT) el.querySelector("a").after(privateLink("Глава 2 и откровенные сцены — в приватке 18+"));
	$("story").append(el);
	el.scrollIntoView({ behavior: "smooth" });
}

let busy = false;
function lock(on) { busy = on; $("send").disabled = $("text").disabled = on; for (const b of $("choices").children) b.disabled = on; }

async function say(text) {
	text = text.trim();
	if (!text || busy) return;
	$("text").value = ""; fit();
	add("me", text);
	lock(true);
	const wait = add("wait", "");
	try { const r = await call("turn", { text }); render(r); remind(r); }
	catch (e) { add("event", "Связь с миром оборвалась. Попробуй ещё раз."); console.warn(e); }
	finally { wait.remove(); lock(false); }
}

// напоминание о приватке: раз в AD_EVERY ходов, когда рядом уже есть девушка и на этом ходу ссылки ещё не было
const AD_EVERY = 8;
const ADS = [
	"То, что здесь обрывается на пороге спальни, в закрытом канале идёт дальше: кадр и продолжение ночи.",
	"В закрытом канале — ночи с Рикой, Саной и Изольдой и откровенные кадры, которым здесь не место.",
	"Хочешь увидеть их ближе? Откровенные сцены этой истории лежат в закрытом канале.",
];
let turns = 0;
function remind(r) {
	if (ADULT || ++turns % AD_EVERY || r.view.ended || !r.view.present.length || r.private || r.blocks.some((b) => b.private)) return;
	add("ad", ADS[(turns / AD_EVERY - 1) % ADS.length], { private: "Открыть приватку 18+" });
}

function restart() { $("story").replaceChildren(); $("say").hidden = false; begin(true); }

// ⋯ — редкое: начать неделю заново (когда хочешь прожить её иначе); с подтверждением, прогресс стирается
const ASK = "Когда хочешь прожить неделю иначе: с первого утра, все девушки ещё в своих мирах. Нынешняя неделя сотрётся.";
$("more").onclick = () => {
	if (busy) return;
	if (inTelegram && tg.showPopup) tg.showPopup({ title: "Начать неделю заново?", message: ASK,
		buttons: [{ id: "reset", type: "destructive", text: "Начать заново" }, { type: "cancel" }] }, (id) => id === "reset" && restart());
	else if (confirm(`Начать неделю заново?

${ASK}`)) restart();
};

// вход в версию 18+: только из Telegram и только подписчику приватки — иначе вместо игры дверь с подпиской
async function allowed() {
	if (!ADULT) return true;
	if (!inTelegram || !MASTER) return false;
	try {
		const r = await fetch(MASTER, { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(15000),
			body: JSON.stringify({ initData: tg.initData, adult: true, check: true }) });
		return (await r.json()).member === true;
	} catch { return false; }
}

async function begin(reset = false) {
	lock(true);
	if (!(await allowed())) {
		$("say").hidden = true; $("clock").textContent = "18+";
		add("event", "Эта версия — для подписчиков закрытого канала. Подпишись и открой её снова из канала.").append(privateLink("Подписаться на приватку 18+"));
		return;
	}
	const wait = add("wait", "");
	try { render(await call("start", reset ? { reset: true } : {})); }
	catch (e) { add("event", "Мир не открылся. Закрой и открой новеллу ещё раз."); console.warn(e); }
	finally { wait.remove(); lock(false); }
}

function fit() { const t = $("text"); t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 120) + "px"; }
$("text").addEventListener("input", fit);
$("text").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); say($("text").value); } });
$("say").addEventListener("submit", (e) => { e.preventDefault(); say($("text").value); });
begin();
