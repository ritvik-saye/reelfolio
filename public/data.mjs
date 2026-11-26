export const columns = {
  comments: ["username", "text", "timestamp", "likes", "id", "parent_id", "comment_url"],
  followers: ["username", "full_name", "profile_url", "is_verified", "is_private", "user_id"],
};
const encoder = new TextEncoder();
const xml = s => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => { let crc = i; for (let j = 0; j < 8; j++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1; return crc >>> 0; });
// XLSX is an Open Packaging Convention ZIP. Store each XML part uncompressed.
function zip(parts) {
  const local = [], directory = []; let position = 0, directorySize = 0;
  function header(size, values) { const bytes = new Uint8Array(size), v = new DataView(bytes.buffer); for (const [offset, n, width] of values) width === 2 ? v.setUint16(offset, n, true) : v.setUint32(offset, n, true); return bytes; }
  for (const [path, source] of Object.entries(parts)) {
    const name = encoder.encode(path), data = encoder.encode(source);
    let crc = 0xffffffff; for (const byte of data) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8); crc = (crc ^ 0xffffffff) >>> 0;
    const a = header(30, [[0, 0x04034b50, 4], [4, 20, 2], [12, 33, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, name.length, 2]]);
    const b = header(46, [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [14, 33, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, name.length, 2], [42, position, 4]]);
    local.push(a, name, data); directory.push(b, name); position += a.length + name.length + data.length; directorySize += b.length + name.length;
  }
  const count = Object.keys(parts).length;
  return new Blob([...local, ...directory, header(22, [[0, 0x06054b50, 4], [8, count, 2], [10, count, 2], [12, directorySize, 4], [16, position, 4]])], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
function workbook(keys, rows) {
  if (rows.length > 1048575) throw Error("Excel supports 1,048,575 data rows per sheet. Choose CSV or JSON for this list.");
  const ns = "http://schemas.openxmlformats.org/", main = ns + "spreadsheetml/2006/main", rel = ns + "officeDocument/2006/relationships", pkg = ns + "package/2006/relationships";
  const sheet = [keys, ...rows.map(r => keys.map(k => r[k]))].map((values, i) => '<row r="' + (i + 1) + '">' + values.map((v, j) => '<c r="' + String.fromCharCode(65 + j) + (i + 1) + '" t="inlineStr"><is><t xml:space="preserve">' + xml(v) + '</t></is></c>').join("") + '</row>').join("");
  return zip({
    "[Content_Types].xml": '<Types xmlns="' + ns + 'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    "_rels/.rels": '<Relationships xmlns="' + pkg + '"><Relationship Id="rId1" Type="' + rel + '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    "xl/workbook.xml": '<workbook xmlns="' + main + '" xmlns:r="' + rel + '"><sheets><sheet name="Export" sheetId="1" r:id="rId1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships xmlns="' + pkg + '"><Relationship Id="rId1" Type="' + rel + '/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/worksheets/sheet1.xml": '<worksheet xmlns="' + main + '"><sheetData>' + sheet + '</sheetData></worksheet>',
  });
}
export function makeFile(mode, rows, format) {
  const keys = columns[mode];
  if (format === "xlsx") return workbook(keys, rows);
  if (format === "json") return new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" });
  if (format === "txt") return new Blob([rows.map(r => keys.map(k => k + ": " + (r[k] ?? "")).join("\n")).join("\n\n")], { type: "text/plain;charset=utf-8" });
  const sep = format === "tsv" ? "\t" : ",";
  function cell(s) { let v = String(s ?? ""); if (/^\s*[=+@-]|^[\t\r\n]/.test(v)) v = "'" + v; return '"' + v.replaceAll('"', '""') + '"'; }
  return new Blob(["﻿", [keys, ...rows.map(r => keys.map(k => r[k]))].map(r => r.map(cell).join(sep)).join("\r\n")], { type: format === "csv" ? "text/csv;charset=utf-8" : "text/tab-separated-values;charset=utf-8" });
}
