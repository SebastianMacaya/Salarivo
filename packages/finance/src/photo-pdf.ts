// One page, one freshly encoded raster and no source filename or metadata.
// All literal segments are ASCII so their lengths are the exact PDF byte offsets.
export function photoPdf(jpeg: Blob, width: number, height: number) {
  const parts: BlobPart[] = [];
  const offsets = ['0000000000 65535 f '];
  let size = 0;
  function write(part: string | Blob) {
    parts.push(part);
    size += typeof part === 'string' ? part.length : part.size;
  }
  function object(...content: (string | Blob)[]) {
    offsets.push(String(size).padStart(10, '0') + ' 00000 n ');
    write((offsets.length - 1) + ' 0 obj\n');
    content.forEach(write);
    write('\nendobj\n');
  }
  const scale = 842 / Math.max(width, height);
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const paint = 'q\n' + w + ' 0 0 ' + h + ' 0 0 cm\n/F Do\nQ\n';
  write('%PDF-1.4\n');
  object('<< /Type /Catalog /Pages 2 0 R >>');
  object('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + w + ' ' + h + '] /Resources << /XObject << /F 4 0 R >> >> /Contents 5 0 R >>');
  object('<< /Type /XObject /Subtype /Image /ColorSpace /DeviceRGB /BitsPerComponent 8 /Width ' + width +
    ' /Height ' + height + ' /Filter /DCTDecode /Length ' + jpeg.size + ' >>\nstream\n', jpeg, '\nendstream');
  object('<< /Length ' + paint.length + ' >>\nstream\n', paint, 'endstream');
  const xref = size;
  write('xref\n0 ' + offsets.length + '\n' + offsets.join('\n') + '\ntrailer\n<< /Size ' +
    offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
  return new File(parts, 'adjunto.pdf', { type: 'application/pdf' });
}
