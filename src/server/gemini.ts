import { GoogleGenAI } from '@google/genai';

// Gemini API の呼び出し。サーバーと取り込みスクリプト（scripts/ingest.mts）の両方から使うので、
// このファイルでは "@/..." の別名を使わない。
// 注意：無料枠では送った内容がGoogleの製品改善に使われる。一般公開の前に有料枠へ切り替える。

// 無料枠では gemini-3.8-flash が1件に数分かかったため、記事の選定・要約も Flash-Lite で行う。
// 日本語の文字列は、スキーマに maxLength を付けないと同じ言葉を繰り返して止まらなくなることがある。
export const GEMINI_MODELS = {
  fast: 'gemini-3.5-flash-lite', // トーンチェック用
  smart: 'gemini-3.5-flash-lite', // 記事の選定・要約用
} as const;

// 「今日の5本」の執筆用。良いモデルから順に頼み、混雑や無料枠の上限（1分5回など）で断られたら次に回す
export const WRITER_MODELS = ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3-flash-preview'];

// これまでに使ったトークンの数（モデルごと）。取り込みの最後に表示する
export const tokenUsage: Record<string, { calls: number; input: number; output: number; thought: number }> = {};

let client: GoogleGenAI | null = null;

export function isGeminiConfigured() {
  return Boolean(process.env.GEMINI_API_KEY);
}

function gemini() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY が設定されていません');
  client ??= new GoogleGenAI({ apiKey });
  return client;
}

// 混雑（503）、無料枠の上限（429）、使えないモデル（404）で断られたか、時間切れになったエラーか
export const isBusy = (e: unknown) =>
  /^(404|429|503)\b|timed? ?out|abort/i.test((e as Error).message ?? '') || [404, 429, 503].includes((e as { status?: number }).status ?? 0);

// 執筆用のモデルに、良いものから順に頼む。どれも混んでいたら1分待ち、全部で5巡まで試す
export async function generateWithWriter<T>(options: Omit<Parameters<typeof generateJson>[0], 'model' | 'noWait'>): Promise<{ result: T; model: string }> {
  let lastError: unknown;
  for (let round = 0; round < 5; round++) {
    if (round > 0) await new Promise((r) => setTimeout(r, 60_000));
    for (const model of WRITER_MODELS) {
      try {
        return { result: await generateJson<T>({ thinking: 'medium', ...options, model, noWait: true }), model };
      } catch (e) {
        lastError = e;
        if (!isBusy(e)) console.warn(`   ${model}：${(e as Error).message.slice(0, 120)}`);
      }
    }
  }
  throw lastError;
}

// JSONスキーマに沿った答えを返してもらう。
// 答えが止まらなくなることがあるので、長さに上限を付け、考える量も控えめにする。
export async function generateJson<T>(options: {
  model: string;
  system: string;
  input: string;
  image?: { data: string; mimeType: string }; // いっしょに見てもらう画像（base64）
  video?: string; // いっしょに見てもらう公開YouTube動画のURL
  schema: Record<string, unknown>;
  maxOutputTokens?: number;
  thinking?: 'low' | 'medium' | 'high'; // 考える量
  noWait?: boolean; // 混雑で断られたり90秒待っても返事がなかったりしたとき、送り直さずにすぐエラーにする
}): Promise<T> {
  // 答えが途中で切れたり壊れたりしたときは、1回だけやり直す
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const interaction = await gemini().interactions.create(
        {
          model: options.model,
          input: options.image
            ? [
                { type: 'image', data: options.image.data, mime_type: options.image.mimeType as 'image/jpeg' },
                { type: 'text', text: options.input },
              ]
            : options.video
              ? [
                  { type: 'video', uri: options.video, resolution: 'low' },
                  { type: 'text', text: options.input },
                ]
              : options.input,
          system_instruction: options.system,
          response_format: { type: 'text', mime_type: 'application/json', schema: options.schema },
          generation_config: { max_output_tokens: options.maxOutputTokens ?? 2048, thinking_level: options.thinking ?? 'low' },
        },
        options.noWait ? { maxRetries: 0, timeout: options.video ? 180_000 : 90_000 } : undefined
      );
      const used = (tokenUsage[options.model] ??= { calls: 0, input: 0, output: 0, thought: 0 });
      used.calls += 1;
      used.input += interaction.usage?.total_input_tokens ?? 0;
      used.output += interaction.usage?.total_output_tokens ?? 0;
      used.thought += interaction.usage?.total_thought_tokens ?? 0;
      const text = interaction.output_text;
      if (!text) throw new Error('Geminiから答えが返ってきませんでした');
      if (interaction.status && interaction.status !== 'completed') throw new Error(`答えが途中で切れました（${interaction.status}）`);
      return JSON.parse(text) as T;
    } catch (e) {
      lastError = e;
      if (options.noWait && isBusy(e)) break;
    }
  }
  throw lastError;
}
