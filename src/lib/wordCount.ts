export interface WordCountStats {
  hanzi: number;       // 纯汉字数（含 CJK 扩展区生僻字）
  latinWords: number;  // 英文单词与数字词组数
  punctuation: number; // 中英文标点与符号数（含 ——、……、～、￥ 等 \p{P} 与 \p{S}）
  coreTotal: number;   // 核心正文词/字数（hanzi + latinWords，不含标点与空白）
  netChars: number;    // 含标点非空总字符数（对齐起点/番茄/晋江等国内网文平台口径）
}

export function countBilingualWords(markdown: string): WordCountStats {
  // 1. 仅剥离行首块级语法与成对行内强调标记，避免误删正文中的合法符号/下划线
  const plain = markdown
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s+/gm, "")
    .replace(/^(\*{3,}|-{3,}|_{3,})$/gm, "")
    .replace(/(\*\*|__)(?=\S)(.*?)(?<=\S)\1/g, "$2")
    .replace(/(\*|_)(?=\S)(.*?)(?<=\S)\1/g, "$2")
    .trim();

  if (!plain) {
    return { hanzi: 0, latinWords: 0, punctuation: 0, coreTotal: 0, netChars: 0 };
  }

  // 2. 精准匹配全部汉字（含古风/仙侠生僻扩展字）
  const hanzi = (plain.match(/\p{Script=Han}/gu) || []).length;

  // 3. 统计英文单词与数字词组数（保留单词内部的撇号与连字符，如 Don't、well-known）
  const latinWords = (
    plain
      .replace(/\p{Script=Han}/gu, " ")
      .match(/[a-zA-Z0-9]+(?:['’-][a-zA-Z0-9]+)*/g) || []
  ).length;

  // 4. 独立统计标点与符号（排除单词内部撇号/连字符后匹配 \p{P} 与 \p{S}）
  const punctuation = (
    plain
      .replace(/[a-zA-Z0-9]+(?:['’-][a-zA-Z0-9]+)*/g, " ")
      .match(/[\p{P}\p{S}]/gu) || []
  ).length;

  // 5. 网文平台口径：去除全部空白字符后的实际字符数（按 Unicode 码点计数避免代理对拆半）
  const netChars = Array.from(plain.replace(/\s+/g, "")).length;

  return {
    hanzi,
    latinWords,
    punctuation,
    coreTotal: hanzi + latinWords,
    netChars,
  };
}
