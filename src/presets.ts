// トップページに並べる例。URL の書き方は spec.ts を参照。

export const linePresets: { name: string; line: string }[] = [
  { name: "東横線・みなとみらい線", line: "東横_みなとみらい" },
  { name: "南北線・目黒線", line: "南北_目黒" },
  { name: "目黒線・東急新横浜線", line: "目黒_東急新横浜" },
  { name: "半蔵門線・田園都市線", line: "半蔵門_田園都市" },
  { name: "大井町線", line: "大井町" },
  { name: "副都心線", line: "副都心" },
  { name: "有楽町線", line: "有楽町" },
  { name: "銀座線", line: "銀座" },
];

export const pathPresets: { name: string; path: string }[] = [
  { name: "武蔵小杉 → 日吉 (東横線・目黒線)", path: "武蔵小杉-日吉" },
  { name: "永田町 → 市ケ谷 (南北線・有楽町線)", path: "永田町-市ケ谷" },
  { name: "永田町 → 市ケ谷 (南北線のみ)", path: "永田町_南北-市ケ谷" },
  { name: "目黒 → 白金高輪 (南北線・三田線の共用区間)", path: "目黒-白金高輪" },
  { name: "白金高輪 → 日吉 (南北線から目黒線へ直通)", path: "白金高輪-日吉" },
  { name: "渋谷 → 自由が丘 → 大井町", path: "渋谷-自由が丘-大井町" },
  { name: "横浜 → 日吉 → 目黒 (東横線から目黒線へ)", path: "横浜_東横-日吉_目黒-目黒" },
];
