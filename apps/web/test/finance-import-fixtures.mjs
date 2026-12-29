import { deflateRawSync, crc32 } from 'node:zlib';

// A tiny synthetic OOXML archive built in memory, including deliberately
// malformed variants for the bounded ZIP reader.
export function zip(parts) {
  const bodies = [], entries = [];
  let start = 0;
  for (const [name, text] of parts) {
    const filename = Buffer.from(name);
    const source = Buffer.from(text);
    const payload = deflateRawSync(source);
    const local = Buffer.alloc(30), entry = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(source), 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(source.length, 22);
    local.writeUInt16LE(filename.length, 26);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(20, 4);
    local.copy(entry, 6, 4, 30);
    entry.writeUInt32LE(start, 42);
    entries.push(entry, filename);
    bodies.push(local, filename, payload);
    start += local.length + filename.length + payload.length;
  }
  const directory = Buffer.concat(entries);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(start, 16);
  return Uint8Array.from(Buffer.concat([...bodies, directory, end])).buffer;
}

export function spreadsheet() {
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const relationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const relns = 'http://schemas.openxmlformats.org/package/2006/relationships';
  return zip([
    ['[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
      <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
    </Types>`],
    ['_rels/.rels', `<Relationships xmlns="${relns}"><Relationship Id="rId1" Type="${relationships}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<workbook xmlns="${ns}" xmlns:r="${relationships}"><sheets>
      <sheet name="Ejemplo QA" sheetId="1" r:id="rId1"/>
    </sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<Relationships xmlns="${relns}">
      <Relationship Id="rId1" Type="${relationships}/worksheet" Target="worksheets/sheet1.xml"/>
      <Relationship Id="rId2" Type="${relationships}/sharedStrings" Target="sharedStrings.xml"/>
    </Relationships>`],
    ['xl/sharedStrings.xml', `<sst xmlns="${ns}"><si><t>Fecha de compra</t></si>
      <si><t>Comercio</t></si><si><t>Importe ARS</t></si><si><t>Tienda Sintetica</t></si></sst>`],
    ['xl/worksheets/sheet1.xml', `<worksheet xmlns="${ns}"><sheetData>
      <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>
      <row r="2"><c r="A2"><v>45292</v></c><c r="B2" t="s"><v>3</v></c><c r="C2"><v>937.08</v></c></row>
      <row r="3"><c r="B3" t="inlineStr"><is><t>Subtotal</t></is></c><c r="C3"><f>SUM(C2)</f><v>937.08</v></c></row>
    </sheetData></worksheet>`],
  ]);
}

export function visaDocument(issuer = 'VISA', holder = 'Tarjeta titular') {
  const lines = [
    issuer, 'Cierre 23/01/2024 Vencimiento 06/02/2024', holder,
    '01/01/2024 009931 * Tienda Sintetica ARS 937,08', '02/01/2024 Reintegro QA ARS 87,08-',
    'Total consumos 850,00 0,00', 'Saldo actual 850,00 0,00',
  ];
  const content = 'BT\n/F1 10 Tf\n50 780 Td\n' + lines.map(text => '(' + text + ') Tj\n0 -16 Td').join('\n') + '\nET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n', xref = 'xref\n0 6\n0000000000 65535 f \n';
  objects.forEach((object, index) => {
    xref += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
  });
  return Buffer.from(pdf + xref + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF\n');
}
