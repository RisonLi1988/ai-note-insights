import { cosineSimilarity } from "./embeddings";
import type { IndexEntry } from "./index-store";

export interface RankableNote {
	path: string;
	title: string;
	createdTs: number;
	content: string;
}

export interface RankOptions {
	/** 额外加权分（如语义相似度、标签/双链重合），键为笔记路径 */
	bonus?: Map<string, number>;
	/** 按相关度直接入选的名额比例，其余按时间分层补足 */
	relevanceRatio?: number;
}

/** 中英混排分词：英文/数字词 + 中文二元组，无需外部分词依赖 */
export function tokenize(text: string): string[] {
	const tokens: string[] = [];
	for (const match of text.toLowerCase().matchAll(/[a-z0-9_]+|[\u4e00-\u9fff]+/g)) {
		const word = match[0];
		if (/^[a-z0-9_]/.test(word)) {
			if (word.length > 1 || /\d/.test(word)) tokens.push(word);
		} else if (word.length === 1) {
			tokens.push(word);
		} else {
			for (let i = 0; i < word.length - 1; i++) tokens.push(word.slice(i, i + 2));
		}
	}
	return tokens;
}

export function termFrequency(text: string): Map<string, number> {
	const tf = new Map<string, number>();
	for (const token of tokenize(text)) {
		tf.set(token, (tf.get(token) ?? 0) + 1);
	}
	return tf;
}

function totalTerms(tf: Map<string, number>): number {
	let sum = 0;
	for (const count of tf.values()) sum += count;
	return sum;
}

/**
 * 本地 BM25-lite 粗排：按词汇重合度打分（标题权重更高），可叠加语义与标签加权，
 * 并为时间轴预留分层名额，避免只挑出近期笔记而丢失早期观点。纯本地计算，不消耗 token。
 */
export function rankNotes<T extends RankableNote>(
	current: Pick<RankableNote, "title" | "content" | "createdTs">,
	notes: T[],
	limit: number,
	options: RankOptions = {}
): T[] {
	if (limit <= 0 || notes.length === 0) return [];
	if (notes.length <= limit) return [...notes];

	const queryTf = termFrequency(`${current.title} ${current.title} ${current.content}`);
	const docTfs = notes.map((note) => termFrequency(`${note.title} ${note.title} ${note.content}`));
	const docLens = docTfs.map(totalTerms);
	const avgLen = docLens.reduce((sum, len) => sum + len, 0) / docLens.length || 1;
	const total = notes.length;

	const df = new Map<string, number>();
	for (const tf of docTfs) {
		for (const term of queryTf.keys()) {
			if (tf.has(term)) df.set(term, (df.get(term) ?? 0) + 1);
		}
	}

	const scored = notes.map((note, index) => {
		const tf = docTfs[index];
		const len = docLens[index];
		let score = 0;
		for (const [term, queryCount] of queryTf) {
			const freq = tf.get(term);
			if (!freq) continue;
			const docFreq = df.get(term) ?? 0;
			const idf = Math.log(1 + (total - docFreq + 0.5) / (docFreq + 0.5));
			const tfNorm = (freq * 2.2) / (freq + 1.2 * (0.25 + (0.75 * len) / avgLen));
			const queryWeight = (queryCount * 2.2) / (queryCount + 1.2);
			score += idf * tfNorm * queryWeight;
		}
		score += options.bonus?.get(note.path) ?? 0;
		return { note, score };
	});
	scored.sort(
		(a, b) =>
			b.score - a.score ||
			a.note.createdTs - b.note.createdTs ||
			a.note.path.localeCompare(b.note.path)
	);
	const scoreByPath = new Map(scored.map((item) => [item.note.path, item.score]));

	const result: T[] = [];
	const chosen = new Set<string>();
	const relevanceSlots = Math.ceil(limit * (options.relevanceRatio ?? 0.7));
	for (const item of scored) {
		if (result.length >= relevanceSlots || item.score <= 0) break;
		result.push(item.note);
		chosen.add(item.note.path);
	}

	// 按创建时间等分桶，每桶补入得分最高的未选笔记，保留各时期脉络
	const byTime = [...notes].sort(
		(a, b) => a.createdTs - b.createdTs || a.path.localeCompare(b.path)
	);
	const bucketCount = Math.min(limit - result.length, byTime.length);
	for (let bucket = 0; bucket < bucketCount && result.length < limit; bucket++) {
		const start = Math.floor((bucket * byTime.length) / bucketCount);
		const end = Math.floor(((bucket + 1) * byTime.length) / bucketCount);
		const candidates = byTime
			.slice(start, end)
			.filter((note) => !chosen.has(note.path))
			.sort((a, b) => (scoreByPath.get(b.path) ?? 0) - (scoreByPath.get(a.path) ?? 0));
		if (candidates[0]) {
			result.push(candidates[0]);
			chosen.add(candidates[0].path);
		}
	}

	for (const item of scored) {
		if (result.length >= limit) break;
		if (!chosen.has(item.note.path)) {
			result.push(item.note);
			chosen.add(item.note.path);
		}
	}
	return result;
}

interface IndexedRankable extends RankableNote {
	tags: string[];
	links: string[];
	headings: string[];
	embedding?: number[];
}

type RankableIndexEntry = IndexEntry & RankableNote;

const SEMANTIC_WEIGHT = 30;
const TAG_WEIGHT = 4;
const LINK_WEIGHT = 3;

function indexedText(
	entry: Pick<IndexEntry, "title" | "tags" | "headings" | "links" | "snippet"> | IndexedRankable
): string {
	const body = "content" in entry ? entry.content : entry.snippet;
	return [
		entry.title,
		entry.title,
		entry.tags.join(" "),
		entry.headings.join(" "),
		entry.links.join(" "),
		body.slice(0, 800),
	].join(" ");
}

/** 基于持久化索引的混合检索：BM25 + 标签/双链 + 语义向量相似度 + 时间分层 */
export function rankIndexedEntries(
	current: Pick<IndexEntry, "title" | "tags" | "headings" | "links" | "snippet" | "createdTs" | "embedding"> & {
		content?: string;
	},
	entries: IndexEntry[],
	limit: number
): IndexEntry[] {
	const currentTags = new Set(current.tags);
	const currentLinks = new Set(current.links);
	const bonus = new Map<string, number>();
	for (const entry of entries) {
		let score = 0;
		const sharedTags = entry.tags.filter((tag) => currentTags.has(tag)).length;
		const sharedLinks = entry.links.filter((link) => currentLinks.has(link)).length;
		score += sharedTags * TAG_WEIGHT + sharedLinks * LINK_WEIGHT;
		if (current.embedding?.length && entry.embedding?.length) {
			score += cosineSimilarity(current.embedding, entry.embedding) * SEMANTIC_WEIGHT;
		}
		if (score > 0) bonus.set(entry.path, score);
	}
	const notes: RankableIndexEntry[] = entries.map((entry) => ({
		...entry,
		content: indexedText(entry),
		title: `${entry.title} ${entry.tags.join(" ")} ${entry.headings.join(" ")}`,
	}));
	const ranked = rankNotes(
		{ title: `${current.title} ${current.tags.join(" ")} ${current.headings.join(" ")}`, createdTs: current.createdTs, content: indexedText(current) },
		notes,
		limit,
		{ bonus, relevanceRatio: current.embedding?.length ? 0.8 : 0.75 }
	);
	const byPath = new Map(entries.map((entry) => [entry.path, entry]));
	return ranked.map((note) => byPath.get(note.path) ?? note);
}
