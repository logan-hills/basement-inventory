// Built from supabase/functions/wall-drops/index.ts by scripts/bundle-function.mjs. Change it there, not here.
import { createClient } from "npm:@supabase/supabase-js@2";
// src/lib/livebot.ts
const DEFAULT_BOT_RULES = {
	claimWords: [
		"sold",
		"deal",
		"mine",
		"claim",
		"wanted"
	],
	cancelWords: [
		"pass",
		"cancel",
		"unsold",
		"nevermind",
		"never mind"
	],
	plainNumbers: true,
	prefixes: [
		"dd",
		"deal",
		"sold",
		"duo"
	]
};
/** "Pass 7384" and "Pass7384" always hand the piece to the next person in line, whatever the shop's settings say. */
const ALWAYS_PASS = ["pass", "passing"];
const passWords = (rules) => [.../* @__PURE__ */ new Set([...ALWAYS_PASS, ...rules.cancelWords.map((w) => w.trim().toLowerCase()).filter(Boolean)])];
/** "DD4821", "DEAL 4821" and "Sold4821" (any case, space or not) always claim, whatever the shop's settings say (Logan, Dec 17 2026). */
const ALWAYS_PREFIX = [
	"dd",
	"deal",
	"sold"
];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** "How much is 4821 deal?" is a question, not a claim. A claim word right before the number ("DD 4821?") always counts. */
function isQuestion(text, claimWords) {
	const end = text.lastIndexOf("?");
	if (end < 0 || !/^\W*(how|what|whats|which|why|when|where|who|is|are|was|were|does|do|did|has|have|any)\b/.test(text)) return false;
	if (claimWords.some((w) => new RegExp(`(^|[^a-z])${esc(w)}[\\s#:-]*\\d`).test(text))) return false;
	return !hasWord(text.slice(end), claimWords);
}
const hasWord = (text, words) => words.some((w) => w.trim() && new RegExp(`(^|[^a-z])${esc(w.trim().toLowerCase())}([^a-z]|$)`).test(text));
/**
* Reads one comment. `known` is the set of Live Numbers the shop has; short numbers like "42" only count
* when they pad to a known Live # (so "I'm 2 minutes late" is never a claim).
*/
function parseComment(raw, rules, known) {
	const full = raw.toLowerCase().replace(/[’']/g, "").trim();
	if (!full) return { kind: "none" };
	const claimWords = [...new Set([
		...rules.claimWords,
		...ALWAYS_PREFIX,
		...rules.prefixes ?? []
	].map((w) => w.trim().toLowerCase()).filter(Boolean))];
	const text = full.replace(new RegExp(`\\b(not|isnt|wasnt|arent|didnt|dont)\\s+(${claimWords.map(esc).join("|")})(?![a-z])`, "g"), "$1");
	const items = [];
	const re = /(\d{1,2})\s*x(?=[\s#]|\d{3}|$)|x\s*(\d{1,2})\b|(?<![a-z])q(?:ty)?\s*(\d{1,2})\b|\((\d{1,2})\)|(\$?)#?(\d+)/g;
	let m;
	let pendingQty = null;
	let lastWasNumber = false;
	while (m = re.exec(text)) {
		const q = m[1] ?? m[2] ?? m[3] ?? m[4];
		if (q !== void 0) {
			const qty = Math.max(1, Math.min(Number(q), 20));
			if (m[1] !== void 0 || !lastWasNumber || !items.length) pendingQty = qty;
			else items[items.length - 1].qty = qty;
			lastWasNumber = false;
			continue;
		}
		const n = m[6];
		lastWasNumber = false;
		if (m[5] || n.length > 4) continue;
		const padded = n.padStart(4, "0");
		if (n.length < 4 && !known.has(padded)) continue;
		if (items.some((i) => i.liveNumber === padded)) continue;
		items.push({
			liveNumber: padded,
			qty: pendingQty ?? 1
		});
		pendingQty = null;
		lastWasNumber = true;
	}
	const real = items.filter((i) => known.has(i.liveNumber));
	const found = real.length ? real : items;
	if (!found.length) return { kind: "none" };
	if (hasWord(text, passWords(rules))) return {
		kind: "cancel",
		items: found
	};
	if (isQuestion(text, claimWords)) return { kind: "none" };
	if (hasWord(text, [...rules.claimWords, ...ALWAYS_PREFIX])) return {
		kind: "claim",
		items: found
	};
	const prefixes = [.../* @__PURE__ */ new Set([...ALWAYS_PREFIX, ...(rules.prefixes ?? []).map((p) => p.trim().toLowerCase()).filter(Boolean)])];
	if (prefixes.some((p) => new RegExp(`(^|[^a-z])${esc(p)}[\\s#:-]*\\d`).test(text))) return {
		kind: "claim",
		items: found
	};
	if (rules.plainNumbers) {
		if (!prefixes.reduce((t, p) => p.trim() ? t.replace(new RegExp(`(^|[^a-z])${esc(p.trim().toLowerCase())}(?=[\\s#:-]*\\d)`, "g"), "$1") : t, text).replace(/#?\d+|\bx\b|\bq(?:ty)?\d*\b|\band\b|\bplease\b|\bpls\b|\bplz\b|[\s,.&+!()x-]/g, "").replace(/[^a-z]/g, "") && real.length) return {
			kind: "claim",
			items: real
		};
	}
	return { kind: "none" };
}
/** Facebook hides some commenters (no id, no name). Each of their comments is its own shopper, so two hidden
*  shoppers are never mixed up (one can't "already have" the other's piece, or pass it away). */
const isHiddenName = (name) => /name hidden by facebook/i.test(name);
/**
* A buyer who asked for 2 and got 1 has their claim split when orders are made: the piece they won is ordered, and
* the one they still want keeps their place in line. The second half remembers the same comment, marked "~2".
*/
const commentOf = (commentId) => commentId?.split("~")[0] ?? null;
const buyerKey = (c) => c.buyer_fb_id ? `fb:${c.buyer_fb_id}` : isHiddenName(c.buyer_name) ? `comment:${commentOf(c.comment_id) ?? c.id ?? Math.random()}` : `name:${c.buyer_name.trim().toLowerCase()}`;
/**
* First come, first served. Each Live # has a number available (from tonight's list, or what's on the shelf).
* Practice claims always come after real ones, so a pretend buyer never holds a piece a real shopper wants.
* Claims already on an order are settled: they keep their pieces, whatever happens to the stock afterwards.
* The rest are filled in comment order; whatever doesn't fit waits in line and moves up when someone drops out.
*/
function allocate(claims, available) {
	const left = new Map(available);
	const out = /* @__PURE__ */ new Map();
	const ordered = [...claims].filter((c) => c.state === "active").sort((a, b) => Number(!a.order_id) - Number(!b.order_id) || Number(a.source === "practice") - Number(b.source === "practice") || a.commented_at.localeCompare(b.commented_at) || (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id.localeCompare(b.id));
	for (const c of ordered) {
		const has = left.get(c.live_number);
		if (c.order_id) {
			left.set(c.live_number, Math.max(0, (has ?? 0) - c.qty));
			out.set(c.id, {
				claim: c,
				won: c.qty,
				waiting: 0
			});
			continue;
		}
		if (has === void 0) {
			out.set(c.id, {
				claim: c,
				won: 0,
				waiting: 0
			});
			continue;
		}
		const won = Math.min(c.qty, has);
		left.set(c.live_number, has - won);
		out.set(c.id, {
			claim: c,
			won,
			waiting: c.qty - won
		});
	}
	return out;
}
/** Who got a piece after a change that they didn't have before (the next in line moving up after a pass). */
function movedUp(before, after, liveNumbers) {
	return [...after.values()].filter((a) => liveNumbers.has(a.claim.live_number) && a.won > (before.get(a.claim.id)?.won ?? 0));
}
/**
* What a new comment should do to the claims, given what's already saved.
* Returns new claims to add and claim ids to cancel.
*/
function applyComment(comment, parsed, existing) {
	if (parsed.kind === "none") return {
		add: [],
		cancel: []
	};
	const who = buyerKey({
		buyer_fb_id: comment.fromId,
		buyer_name: comment.fromName,
		comment_id: comment.id
	});
	const mine = existing.filter((c) => c.state === "active" && buyerKey(c) === who);
	if (parsed.kind === "cancel") {
		const nums = new Set(parsed.items.map((i) => i.liveNumber));
		return {
			add: [],
			cancel: mine.filter((c) => nums.has(c.live_number) && !c.passed_at && Date.parse(c.commented_at) <= Date.parse(comment.at)).map((c) => c.id)
		};
	}
	const add = [];
	for (const it of parsed.items) {
		const have = mine.filter((c) => c.live_number === it.liveNumber).reduce((s, c) => s + c.qty, 0);
		if (have === 0) add.push({
			live_number: it.liveNumber,
			qty: it.qty
		});
		else if (it.qty > have) add.push({
			live_number: it.liveNumber,
			qty: it.qty - have
		});
	}
	return {
		add,
		cancel: []
	};
}
// src/lib/wallClaims.ts
const FILLER = [
	"please",
	"pls",
	"plz",
	"plse",
	"me",
	"this",
	"it",
	"one",
	"i",
	"ill",
	"take",
	"want",
	"need",
	"the",
	"to",
	"for",
	"and",
	"yes",
	"on",
	"thanks",
	"thank",
	"you",
	"ty",
	"qty",
	"x",
	"my",
	"have"
];
const words = (s) => s.toLowerCase().replace(/[’']/g, "").split(/[^a-z0-9]+/).filter(Boolean);
/**
* One comment under a wall drop. `known` = the Live #s in this drop, `here` = the piece this comment sits under (its own
* post, or its photo in a post with every piece). A Live # in the comment always wins. With no number, a comment that is
* nothing but a claim or pass word ("Sold!", "mine please", "DD x2", "pass") counts for the piece it's under.
* Numbers that aren't in this drop are never claims here.
*/
function parseWallComment(text, rules, known, here) {
	const only = (p) => {
		if (p.kind === "none") return p;
		const items = p.items.filter((i) => known.has(i.liveNumber));
		return items.length ? {
			kind: p.kind,
			items
		} : { kind: "none" };
	};
	const direct = only(parseComment(text, rules, known));
	if (direct.kind !== "none" || !here || text.includes("?")) return direct;
	const say = new Set([
		...rules.claimWords,
		...ALWAYS_PREFIX,
		...rules.prefixes ?? [],
		...passWords(rules)
	].flatMap(words));
	const all = words(text);
	if (!all.some((w) => say.has(w))) return { kind: "none" };
	if (all.some((w) => !say.has(w) && !FILLER.includes(w) && !/^(x\d{1,2}|\d{1,2}x)$/.test(w))) return { kind: "none" };
	return only(parseComment(`${text} ${here}`, rules, known));
}
/** Facebook can show one comment under both a post and its photo, with a different first half: the last part is the same. */
const commentTail = (id) => (id ?? "").split("~")[0].split("_").pop() ?? "";
// supabase/functions/wall-drops/index.ts
function envKey(legacy, modern) {
	const v = Deno.env.get(legacy);
	if (v) return v;
	try {
		const o = JSON.parse(Deno.env.get(modern) ?? "{}");
		return o.default ?? Object.values(o)[0];
	} catch {
		return "";
	}
}
const GRAPH = Deno.env.get("FB_GRAPH_URL") ?? "https://graph.facebook.com/v25.0";
const SITE = (Deno.env.get("SITE_URL") ?? "https://www.novascanapp.com").replace(/\/$/, "");
const cors = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type"
};
const HIDDEN_NAME = "Shopper (name hidden by Facebook)";
const SOLD_OUT = "🔴 SOLD OUT 🔴";
const RUN_MS = 45e3;
const LOCK_MS = 18e4;
const MAX_REPLIES = 40;
var FbError = class extends Error {
	code;
	sub;
	constructor(m, code = 0, sub = 0) {
		super(m);
		this.code = code;
		this.sub = sub;
	}
};
async function graph(path, params, method = "POST") {
	const q = new URLSearchParams(params);
	const res = method === "GET" ? await fetch(path.startsWith("http") ? path : `${GRAPH}/${path}?${q}`) : await fetch(`${GRAPH}/${path}`, {
		method,
		body: q
	});
	const json = await res.json().catch(() => ({}));
	if (!res.ok || json.error) throw new FbError(json.error?.error_user_msg || json.error?.message || `Facebook error ${res.status}`, json.error?.code, json.error?.error_subcode);
	return json;
}
/** The post isn't on the Page any more (someone deleted it on Facebook). */
const isGone = (e) => e instanceof FbError && e.code === 100 && e.sub === 33;
function plain(e) {
	const m = e.message ?? String(e), code = e instanceof FbError ? e.code : 0;
	if (code === 190) return "The Facebook connection ran out. A host reconnects the Page once: Shared Page > Host tools > Reconnect.";
	if (code === 10 || code >= 200 && code < 300) return "The Page connection needs permission to post and read comments. A host reconnects the Page once: Shared Page > Host tools > Reconnect.";
	if ([
		4,
		17,
		32,
		368,
		613
	].includes(code)) return "Facebook asked us to slow down. We'll keep trying.";
	return m;
}
const showNum = (n) => n === "0100" ? "100" : n;
const nth = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : [
	"th",
	"st",
	"nd",
	"rd"
][n % 10] ?? "th"}`;
Deno.serve(async (req) => {
	if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
	const db = createClient(Deno.env.get("SUPABASE_URL"), envKey("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS"), { auth: { persistSession: false } });
	const must = (r) => {
		if (r.error) throw new Error(r.error.message);
		return r.data;
	};
	const started = Date.now();
	const timeLeft = () => Date.now() - started < RUN_MS;
	const out = (body, status = 200) => new Response(JSON.stringify(body), {
		status,
		headers: {
			...cors,
			"Content-Type": "application/json"
		}
	});
	const setDrop = async (id, patch) => {
		must(await db.from("wall_drops").update(patch).eq("id", id));
	};
	const setPost = async (id, patch) => {
		must(await db.from("wall_posts").update({
			...patch,
			updated_at: (/* @__PURE__ */ new Date()).toISOString()
		}).eq("id", id));
	};
	async function pageOf(d) {
		const [{ data: t }, { data: s }] = await Promise.all([db.from("stage_page_tokens").select("page_token,scopes").eq("stage_id", d.stage_id ?? "00000000-0000-0000-0000-000000000000").maybeSingle(), db.from("stages").select("fb_page_id").eq("id", d.stage_id ?? "00000000-0000-0000-0000-000000000000").maybeSingle()]);
		if (!t || !s?.fb_page_id) throw new Error("The Facebook Page is not connected. A host connects it in Shared Page > Host tools.");
		return {
			id: s.fb_page_id,
			token: t.page_token,
			scopes: t.scopes ?? []
		};
	}
	const available = async (d) => new Map((must(await db.rpc("live_available", { p_live: d.live_id })) ?? []).map((a) => [a.live_number, a.available]));
	async function publish(d, page) {
		const posts = must(await db.from("wall_posts").select("*").eq("drop_id", d.id).order("sort"));
		for (const p of posts) if (p.status === "posting" && Date.now() - Date.parse(p.updated_at) > LOCK_MS) {
			p.status = "failed";
			await setPost(p.id, {
				status: "failed",
				error: "We lost the connection while posting this one. Look on your Page first: if it isn't there, tap Try again."
			});
		}
		const have = await available(d);
		let trouble = "";
		for (const p of posts) {
			if (p.status !== "waiting") continue;
			if (!timeLeft()) return;
			if (p.live_number && !(have.get(p.live_number) ?? 0)) {
				p.status = "removed";
				await setPost(p.id, {
					status: "removed",
					error: "Sold before it was posted, so we left it out."
				});
				continue;
			}
			p.status = "posting";
			await setPost(p.id, {
				status: "posting",
				error: null
			});
			try {
				const photos = [];
				if (p.photos.length) {
					const { data: urls, error } = await db.storage.from("item-photos").createSignedUrls(p.photos.map((x) => x.path), 3600);
					if (error) throw new Error(`The photos didn't load: ${error.message}`);
					for (const [i, x] of p.photos.entries()) {
						const url = urls?.[i]?.signedUrl;
						if (!url) continue;
						const up = await graph(`${page.id}/photos`, {
							url,
							published: "false",
							...d.style === "album" ? { caption: `#${showNum(x.live_number)}` } : {},
							access_token: page.token
						});
						photos.push({
							fb: up.id,
							num: x.live_number
						});
					}
				}
				const made = await graph(`${page.id}/feed`, {
					message: p.message,
					access_token: page.token,
					...Object.fromEntries(photos.map((x, i) => [`attached_media[${i}]`, JSON.stringify({ media_fbid: x.fb })]))
				});
				p.status = "posted";
				await setPost(p.id, {
					status: "posted",
					fb_post_id: made.id,
					fb_photos: Object.fromEntries(photos.map((x) => [x.fb, x.num])),
					posted_at: (/* @__PURE__ */ new Date()).toISOString()
				});
				const link = await graph(made.id, {
					fields: "permalink_url",
					access_token: page.token
				}, "GET").catch(() => null);
				if (link?.permalink_url) await setPost(p.id, { permalink: link.permalink_url });
			} catch (e) {
				trouble = plain(e);
				p.status = "failed";
				await setPost(p.id, {
					status: "failed",
					error: trouble
				});
				if (e instanceof FbError && (e.code === 190 || e.code === 10 || e.code === 368 || e.code >= 200 && e.code < 300)) {
					for (const r of posts) if (r.status === "waiting") {
						r.status = "failed";
						await setPost(r.id, {
							status: "failed",
							error: trouble
						});
					}
					break;
				}
			}
		}
		const up = posts.some((p) => p.status === "posted");
		d.status = up ? "open" : "failed";
		await setDrop(d.id, {
			status: d.status,
			last_error: trouble || (up ? null : "Nothing was posted: every piece had already sold.")
		});
	}
	async function readObject(id, since, page) {
		const list = [];
		let next = null;
		for (let n = 0; n < 30; n++) {
			const j = next ? await graph(next, {}, "GET") : await graph(`${id}/comments`, {
				fields: "id,message,created_time,from{id,name}",
				filter: "stream",
				order: "chronological",
				limit: "100",
				...since ? { since: String(since) } : {},
				access_token: page.token
			}, "GET");
			for (const c of j.data ?? []) {
				if (!c.id || !c.message || c.from?.id === page.id) continue;
				list.push({
					id: c.id,
					text: c.message,
					fromId: c.from?.id ?? null,
					fromName: c.from?.name ?? HIDDEN_NAME,
					at: new Date(c.created_time ?? Date.now()).toISOString()
				});
			}
			next = j.paging?.next ?? null;
			if (!next) break;
		}
		return list;
	}
	async function read(d, page) {
		const [posts, claimRows, shop, have] = await Promise.all([
			db.from("wall_posts").select("*").eq("drop_id", d.id).eq("status", "posted").order("sort").then(must),
			loadClaims(d.live_id),
			db.from("shops").select("name,plan,settings").eq("id", d.shop_id).single().then(must),
			available(d)
		]);
		let claims = claimRows;
		const items = must(await db.from("live_items").select("variant_id, variant:variants(live_number, item:items(name))").eq("live_id", d.live_id));
		const byNum = new Map(items.filter((i) => i.variant).map((i) => [i.variant.live_number, {
			variantId: i.variant_id,
			name: i.variant.item?.name ?? ""
		}]));
		const known = new Set(byNum.keys());
		const rules = {
			...DEFAULT_BOT_RULES,
			...shop.settings?.botRules ?? {}
		};
		const readAt = (/* @__PURE__ */ new Date()).toISOString();
		const since = d.last_read_at ? Math.floor(Date.parse(d.last_read_at) / 1e3) - 600 : 0;
		const seen = /* @__PURE__ */ new Map();
		let trouble = "", missed = false;
		const targets = posts.flatMap((p) => [{
			p,
			id: p.fb_post_id,
			here: p.live_number,
			main: true
		}, ...Object.entries(p.fb_photos ?? {}).map(([id, num]) => ({
			p,
			id,
			here: num,
			main: false
		}))]);
		for (let i = 0; i < targets.length; i += 6) await Promise.all(targets.slice(i, i + 6).map(async (t) => {
			try {
				for (const c of await readObject(t.id, since, page)) {
					const tail = commentTail(c.id), had = seen.get(tail);
					if (!had) seen.set(tail, {
						c,
						here: t.here
					});
					else had.here ??= t.here;
				}
			} catch (e) {
				if (isGone(e)) {
					if (t.main) await setPost(t.p.id, {
						status: "removed",
						error: "This post was deleted on Facebook."
					});
				} else {
					missed = true;
					trouble = plain(e);
				}
			}
		}));
		if (missed) {
			await setDrop(d.id, { last_error: `We couldn't read the comments just now: ${trouble}` });
			return {
				claims: 0,
				failed: true
			};
		}
		const replies = [];
		const say = (cl, event, pos) => {
			const id = commentOf(cl.comment_id);
			if (id) replies.push({
				commentId: id,
				name: cl.buyer_name,
				event,
				num: cl.live_number,
				pos
			});
		};
		const counted = new Set(claims.map((c) => commentTail(c.comment_id)));
		let fresh = 0;
		const toRegister = [];
		for (const { c, here } of [...seen.values()].sort((a, b) => a.c.at.localeCompare(b.c.at) || a.c.id.localeCompare(b.c.id))) {
			if (counted.has(commentTail(c.id)) || Date.parse(c.at) > Date.parse(d.close_at) + 6e4) continue;
			if (/\bregister(ed|ing)?\b/i.test(c.text)) {
				toRegister.push(c);
				continue;
			}
			const { add, cancel } = applyComment(c, parseWallComment(c.text, rules, known, here), claims);
			if (add.length) {
				const rows = add.map((a) => ({
					shop_id: d.shop_id,
					live_id: d.live_id,
					fb_video_id: null,
					comment_id: c.id,
					comment_text: c.text,
					commented_at: c.at,
					buyer_fb_id: c.fromId,
					buyer_name: c.fromName,
					live_number: a.live_number,
					variant_id: byNum.get(a.live_number).variantId,
					qty: a.qty,
					source: "facebook"
				}));
				const r = await db.from("live_claims").insert(rows).select(CLAIM_SELECT);
				if (r.error) {
					if (r.error.code === "23505") continue;
					throw new Error(r.error.message);
				}
				const mine = r.data;
				claims = [...claims, ...mine];
				fresh += mine.length;
				const a = allocate(claims, have);
				for (const cl of mine) {
					const got = a.get(cl.id);
					if (got?.won) say(cl, "won");
					else if (got?.waiting) say(cl, "waiting", [...a.values()].filter((x) => x.claim.live_number === cl.live_number && x.waiting > 0).findIndex((x) => x.claim.id === cl.id) + 1);
				}
			} else if (cancel.length) {
				const before = allocate(claims, have);
				const mark = {
					passed_at: c.at,
					pass_text: c.text
				};
				const free = must(await db.from("live_claims").update({
					...mark,
					state: "passed"
				}).in("id", cancel).eq("state", "active").is("passed_at", null).is("order_id", null).select("id"));
				const held = must(await db.from("live_claims").update(mark).in("id", cancel).eq("state", "active").is("passed_at", null).select("id"));
				const gone = new Set(free.map((x) => x.id)), flagged = new Set(held.map((x) => x.id));
				claims = claims.map((x) => gone.has(x.id) ? {
					...x,
					...mark,
					state: "passed"
				} : flagged.has(x.id) ? {
					...x,
					...mark
				} : x);
				const nums = new Set(claims.filter((x) => gone.has(x.id)).map((x) => x.live_number));
				for (const n of nums) say({
					comment_id: c.id,
					buyer_name: c.fromName,
					live_number: n
				}, "passed");
				for (const u of movedUp(before, allocate(claims, have), nums)) if (u.claim.source === "facebook") say(u.claim, "moved_up");
			}
		}
		await setDrop(d.id, {
			last_read_at: readAt,
			last_error: null
		});
		d.last_read_at = readAt;
		const replyError = await answer(replies, page, byNum);
		for (const c of toRegister) await register(d, page, shop, c);
		await markSold(posts, allocate(claims, have), have, page);
		if (replyError !== null) await setDrop(d.id, { reply_error: replyError || null });
		return {
			claims: fresh,
			failed: false
		};
	}
	const CLAIM_SELECT = "id,live_number,variant_id,buyer_fb_id,buyer_name,qty,state,commented_at,created_at,comment_text,comment_id,source,order_id,passed_at,pass_text";
	async function loadClaims(liveId) {
		const list = [];
		for (let from = 0;; from += 1e3) {
			const rows = must(await db.from("live_claims").select(CLAIM_SELECT).eq("live_id", liveId).order("id").range(from, from + 999));
			list.push(...rows);
			if (rows.length < 1e3) return list;
		}
	}
	/** Answers under each claim, as the Page. Returns null when there was nothing to say, '' when all went out, or what went wrong. */
	async function answer(replies, page, byNum) {
		if (!replies.length) return null;
		if (!page.scopes.includes("pages_manage_engagement")) return "The Page connection needs permission to reply to comments. A host reconnects the Page once: Shared Page > Host tools > Reconnect.";
		let bad = "";
		for (const r of replies.slice(0, MAX_REPLIES)) {
			const first = r.name === HIDDEN_NAME ? "" : r.name.trim().split(/\s+/)[0];
			const hi = first ? `${first}, ` : "", name = byNum.get(r.num)?.name.replace(/\s+/g, " ").trim().slice(0, 60);
			const item = `#${showNum(r.num)}${name ? ` (${name})` : ""}`;
			const message = r.event === "won" ? `🎉 ${hi}you snagged ${item}! It's yours. Your invoice is on the way 💛` : r.event === "waiting" ? `I'm sorry ${first || "love"}, ${item} is already claimed. If someone passes, you are ${nth(r.pos ?? 1)} in line 💛` : r.event === "passed" ? `👍 Got it${first ? `, ${first}` : ""}! You passed on ${item}, so it goes to the next person in line.` : `🎉 Good news ${first || "love"}! Someone passed, so ${item} is yours now. Your invoice is on the way 💛`;
			try {
				await graph(`${r.commentId}/comments`, {
					message,
					access_token: page.token
				});
			} catch (e) {
				if (!isGone(e)) bad = plain(e);
			}
		}
		return bad;
	}
	/** REGISTER: one private message with their own sign-up link, the same as on a live (fb-register). Crown and up. */
	async function register(d, page, shop, c) {
		if (!page.scopes.includes("pages_messaging")) return;
		const { data: ok } = await db.rpc("shop_can", {
			p_shop: d.shop_id,
			p_feature: "toolkit"
		});
		if (!ok) return;
		const { data: done } = await db.from("fb_registrations").select("id").eq("comment_id", c.id).maybeSingle();
		if (done) return;
		const b = /* @__PURE__ */ new Uint8Array(18);
		crypto.getRandomValues(b);
		const token = btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
		const row = {
			shop_id: d.shop_id,
			live_id: d.live_id,
			page_id: page.id,
			comment_id: c.id,
			token,
			fb_user_id: c.fromId,
			fb_name: c.fromId ? c.fromName : null,
			step: "sent"
		};
		const { error } = await db.from("fb_registrations").insert(row);
		if (error) return;
		const first = c.fromId ? c.fromName.trim().split(/\s+/)[0] : "there";
		const text = `Hi ${first}! 👑 Thanks for registering with ${shop.name}. This message is private, just you and us.\n\nTap your link to add your name, email, phone and shipping address, so your orders can ship to you:\n${SITE}/#/r/${token}\n\nIt takes about a minute. Only ${shop.name} sees what you type.`;
		try {
			const s = await graph(`${page.id}/messages`, {
				recipient: JSON.stringify({ comment_id: c.id }),
				message: JSON.stringify({ text }),
				access_token: page.token
			});
			await db.from("fb_registrations").update({
				psid: s.recipient_id ?? null,
				step: "link"
			}).eq("comment_id", c.id);
			if (page.scopes.includes("pages_manage_engagement")) await graph(`${c.id}/comments`, {
				message: `💌 Hi ${first}! Check your messages: we just sent you a private link to set up your account.`,
				access_token: page.token
			}).catch(() => null);
		} catch (e) {
			await db.from("fb_registrations").update({
				step: "failed",
				error: plain(e)
			}).eq("comment_id", c.id);
		}
	}
	/** Puts SOLD OUT on top of a piece's own post, and takes it off again when someone passes. */
	async function markSold(posts, a, have, page) {
		for (const p of posts) {
			if (!p.live_number || !p.fb_post_id) continue;
			const out = [...a.values()].reduce((n, x) => n + (x.claim.live_number === p.live_number ? x.won : 0), 0) >= (have.get(p.live_number) ?? 0);
			if (out === !!p.sold_out_at) continue;
			try {
				await graph(p.fb_post_id, {
					message: out ? `${SOLD_OUT}\n\n${p.message}` : p.message,
					access_token: page.token
				});
				await setPost(p.id, { sold_out_at: out ? (/* @__PURE__ */ new Date()).toISOString() : null });
			} catch {}
		}
	}
	try {
		const { drop_id } = await req.json().catch(() => ({}));
		const nowIso = (/* @__PURE__ */ new Date()).toISOString();
		let q = db.from("wall_drops").select("*").in("status", [
			"scheduled",
			"posting",
			"open"
		]).lte("post_at", nowIso).order("last_read_at", {
			ascending: true,
			nullsFirst: true
		}).limit(100);
		if (typeof drop_id === "string") q = q.eq("id", drop_id);
		let ran = 0, claims = 0, failed = 0;
		for (const d of must(await q)) {
			if (!timeLeft()) break;
			const age = Date.now() - Date.parse(d.last_read_at ?? d.post_at), young = Date.now() - Date.parse(d.post_at) < 864e5;
			const closing = Date.parse(d.close_at) <= Date.now();
			if (!(d.status !== "open" || !d.last_read_at || closing || age > (drop_id ? 5e3 : young ? 5e4 : 57e4))) continue;
			if (!must(await db.from("wall_drops").update({ lock_until: new Date(Date.now() + LOCK_MS).toISOString() }).eq("id", d.id).eq("status", d.status).lt("lock_until", (/* @__PURE__ */ new Date()).toISOString()).select("id")).length) continue;
			ran++;
			try {
				const page = await pageOf(d);
				if (d.status === "scheduled") {
					const { data: paid } = await db.rpc("shop_has_addon", {
						p_shop: d.shop_id,
						p_addon: "wall_drops"
					});
					if (!paid) {
						await setDrop(d.id, {
							status: "failed",
							last_error: "Wall drops isn't on your plan right now, so nothing was posted."
						});
						await db.from("wall_posts").update({
							status: "failed",
							error: "Not posted"
						}).eq("drop_id", d.id).eq("status", "waiting");
						continue;
					}
					await setDrop(d.id, { status: "posting" });
					d.status = "posting";
				}
				if (d.status === "posting") await publish(d, page);
				else {
					const r = await read(d, page);
					claims += r.claims;
					if (r.failed) failed++;
					if (closing && (!r.failed || Date.now() - Date.parse(d.close_at) > 864e5)) must(await db.from("wall_drops").update({ status: "closed" }).eq("id", d.id).eq("status", "open"));
				}
			} catch (e) {
				failed++;
				console.error("wall drop", d.id, e.message);
				await db.from("wall_drops").update({
					last_error: plain(e),
					...d.status === "scheduled" ? { status: "failed" } : {}
				}).eq("id", d.id);
				if (d.status === "scheduled") await db.from("wall_posts").update({
					status: "failed",
					error: plain(e)
				}).eq("drop_id", d.id).eq("status", "waiting");
			} finally {
				await db.from("wall_drops").update({ lock_until: (/* @__PURE__ */ new Date(0)).toISOString() }).eq("id", d.id);
			}
		}
		return out({
			ok: true,
			ran,
			claims,
			failed
		});
	} catch (e) {
		console.error("wall-drops", e.message);
		return out({ error: "Wall drops hit a snag. Try again in a minute." }, 500);
	}
});
