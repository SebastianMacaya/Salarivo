const economicField = /alquil|locaci[oó]n|canon|inicio|fin del|vigencia|per[ií]odo|plazo|meses|trimestr|semestr|anual|[ií]ndice|IPC|ICL|ajuste|venc|inmobiliaria|moneda|d[oó]lar|dep[oó]sito|expensas|agua|municip|servicio|comisi[oó]n|saldo|bonific|liquidaci[oó]n|factura|importe|total|pesos|\$|\b(?:USD|ARS|IVA|ABL|gas|luz)\b/i;
const identityField = /\b(?:DNI|CUIT|CUIL|CBU|CVU|alias|domicilio|tel[eé]fono)\b|@|\b\d{11,}\b/i;

export function economicCandidates(sources: string[]) {
  return sources.map(page => page.split(/\r?\n/).map(line => line.trim())
    .filter(line => line.length <= 512 && economicField.test(line) && !identityField.test(line))
    .join('\n'));
}
