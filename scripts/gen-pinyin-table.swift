// 生成 src/shared/pinyin-table.ts（命令面板拼音搜索用）。
// 用法：swift scripts/gen-pinyin-table.swift > src/shared/pinyin-table.ts
// 原理：对 GB2312 一、二级汉字（6763 个，都在 U+4E00–U+9FA5 里）逐字调系统的
// CFStringTransform(MandarinLatin) 再去声调；ü 写成 v（lü → lv）。多音字取系统默认读音。
// 手工补的姓名读音在 src/shared/pinyin-match.ts 里（EXTRA）。
import Foundation

let euc = CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.EUC_CN.rawValue))
var groups: [String: String] = [:]
for u in 0x4E00...0x9FA5 {
  guard let sc = Unicode.Scalar(u) else { continue }
  let ch = String(Character(sc))
  // GB2312 一级 0xB0A1–0xD7F9，二级 0xD8A1–0xF7FE（EUC-CN 双字节，首字节 B0–F7）
  guard let d = ch.data(using: String.Encoding(rawValue: euc)), d.count == 2, d[0] >= 0xB0, d[0] <= 0xF7 else { continue }
  let m = NSMutableString(string: ch)
  CFStringTransform(m, nil, kCFStringTransformMandarinLatin, false)
  var py = m as String
  // 先分解，u + U+0308（分音符）= ü，改写成 v；不能用字符串替换（Swift 会把 ü 当 u 的等价写法）
  var sc2: [Unicode.Scalar] = []
  for s in py.decomposedStringWithCanonicalMapping.unicodeScalars {
    if s.value == 0x308, sc2.last == "u" { sc2[sc2.count - 1] = "v" } else if s.value != 0x308 { sc2.append(s) }
  }
  py = String(String.UnicodeScalarView(sc2))
  let m2 = NSMutableString(string: py)
  CFStringTransform(m2, nil, kCFStringTransformStripDiacritics, false)
  py = (m2 as String).lowercased().trimmingCharacters(in: .whitespaces)
  guard !py.isEmpty, py.allSatisfy({ $0 >= "a" && $0 <= "z" }) else { continue }
  groups[py, default: ""] += ch
}
var out = "// 由 scripts/gen-pinyin-table.swift 生成（macOS 系统转换，GB2312 一、二级汉字，无声调，ü 写成 v），别手改。\n"
out += "// 键是拼音，值是该读音的汉字；多音字只列系统默认读音。\n"
out += "export const PINYIN_TABLE: Record<string, string> = {\n"
let keys = groups.keys.sorted()
out += keys.map { "  \($0): '\(groups[$0]!)'" }.joined(separator: ",\n")
out += "\n}\n"
print(out, terminator: "")
