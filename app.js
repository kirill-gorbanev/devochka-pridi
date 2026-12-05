// Экран новеллы: лента истории, варианты, свободная речь.
// На облаке Telegram (*.tgcloud.ai) ходы идут через Serverless с ИИ-мастером. На любом другом хостинге
// (GitHub Pages, локально) — тот же движок прямо в браузере, без мастера; сохранение — в облаке Telegram у игрока.
const tg = window.Telegram?.WebApp;
const inTelegram = Boolean(tg?.initData);
const $ = (id) => document.getElementById(id);
const CHANNEL = "https://t.me/devochka_pridi";
if (inTelegram) { tg.ready(); tg.expand(); }

let call;
if (inTelegram && location.host.endsWith(".tgcloud.ai")) {
	call = (name, input) => new Promise((ok, fail) => tg.Serverless.call(name, input, (err, res) => (err ? fail(err) : ok(res))));
} else {
	// движок рядом со страницей (сборка сайта кладёт его в engine/) или из исходников при локальном просмотре
	const eng = await import("./engine/engine.js").catch(() => import("../tgcloud/lib/engine.js"));
	const KEY = "week1";
	const cloud = inTelegram && tg.isVersionAtLeast?.("6.9") ? tg.CloudStorage : null;
	const local = () => { try { return JSON.parse(localStorage.getItem(KEY) ?? "null"); } catch { return null; } };
	// облако Telegram отвечает не во всех клиентах (Desktop может молчать) — через 1,5 с берём сохранение с устройства
	const load = () => new Promise((ok) => {
		if (!cloud) return ok(local());
		const t = setTimeout(() => ok(local()), 1500);
		try { cloud.getItem(KEY, (err, v) => { clearTimeout(t); try { ok(!err && v ? JSON.parse(v) : local()); } catch { ok(local()); } }); }
		catch { clearTimeout(t); ok(local()); }
	});
	const save = (s) => {
		// у облака Telegram 4096 знаков на значение: история сокращается, пока не влезет
		let keep = { ...s }, json = JSON.stringify(keep);
		while (json.length > 4000 && keep.log.length) { keep = { ...keep, log: keep.log.slice(1) }; json = JSON.stringify(keep); }
		try { localStorage.setItem(KEY, json); } catch {}
		try { cloud?.setItem(KEY, json); } catch {}
	};
	let st = null;
	const turn = (text) => {
		const { state, events, act } = eng.step(st, text); st = state;
		const fb = eng.fallback(st, text, events.length > 0, act);
		if (fb.narration) st.log.push({ who: "мастер", text: fb.narration });
		save(st);
		return { blocks: [...events.map((e) => ({ kind: "event", text: e.text, lost: e.lost })), ...(fb.narration ? [{ kind: "narr", text: fb.narration }] : [])], choices: fb.choices, view: eng.view(st) };
	};
	const kindOf = (w) => (w === "тимур" ? "me" : w === "событие" ? "event" : w === "мастер" ? "narr" : "line");
	call = async (name, input) => {
		if (name === "turn") return turn(input.text);
		const old = input?.reset ? null : await load();
		if (!old) { st = eng.newState(); return turn(""); }
		st = old;
		return { blocks: st.log.slice(-6).map((l) => ({ kind: kindOf(l.who), who: l.who, text: l.text })), choices: st.ended ? [] : eng.fallback(st).choices, view: eng.view(st) };
	};
}

function add(kind, text, extra = {}) {
	const el = document.createElement("div");
	el.className = kind;
	if (kind === "line") { el.dataset.who = extra.who; el.innerHTML = "<b></b><span></span>"; el.querySelector("b").textContent = extra.who; el.querySelector("span").textContent = text; }
	else el.textContent = text;
	if (extra.lost) { const l = document.createElement("span"); l.className = "lost"; l.textContent = extra.lost; el.append(l); }
	$("story").append(el);
	el.scrollIntoView({ behavior: "smooth", block: "end" });
	return el;
}

function render(r) {
	for (const b of r.blocks) add(b.kind === "line" && b.who === "тимур" ? "me" : b.kind, b.text, b);
	$("clock").textContent = r.view.clock;
	$("place").textContent = [r.view.place, ...r.view.present].join(" · ");
	$("choices").replaceChildren(...r.choices.map((c) => { const b = document.createElement("button"); b.type = "button"; b.textContent = c; b.onclick = () => say(c); return b; }));
	if (r.view.ended) end(r.view);
}

function end(v) {
	$("say").hidden = true;
	const el = document.createElement("div");
	el.className = "end";
	el.innerHTML = `<h2>Конец главы 1</h2><p></p><a href="${CHANNEL}">Что дальше — в канале</a><button type="button">Прожить неделю заново</button>`;
	el.querySelector("p").textContent = v.leader ? `Ближе всех к тебе стала ${v.leader}.` : "Ты остался один.";
	el.querySelector("a").onclick = (e) => { if (inTelegram) { e.preventDefault(); tg.openTelegramLink(CHANNEL); } };
	el.querySelector("button").onclick = () => { $("story").replaceChildren(); $("say").hidden = false; begin(true); };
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
	try { render(await call("turn", { text })); }
	catch (e) { add("event", "Связь с миром оборвалась. Попробуй ещё раз."); console.warn(e); }
	finally { wait.remove(); lock(false); }
}

async function begin(reset = false) {
	lock(true);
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
