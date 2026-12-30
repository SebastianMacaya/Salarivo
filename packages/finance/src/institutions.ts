// Shared local presets and aliases. See docs/finance-identities.md.
export type Institution = {
  id: string;
  name: string;
  short: string;
  color: string;
  secondary: string;
  textColor: string;
  background: "gradient" | "solid";
  logo?: string;
  kind: "bank" | "wallet" | "investment" | "cash" | "other";
  aliases: readonly string[];
  products: readonly string[];
  country: "AR";
  active: boolean;
  generic?: boolean;
};

export type Network = Pick<Institution, "id" | "name" | "short" | "color" | "logo">;

export const networks: readonly Network[] = [
  { id: "visa", name: "Visa", short: "V", color: "#1434CB", logo: "/finance/visa.svg" },
  { id: "mastercard", name: "Mastercard", short: "MC", color: "#EB001B", logo: "/finance/mastercard.svg" },
  { id: "amex", name: "American Express", short: "AX", color: "#016FD0", logo: "/finance/amex.svg" },
  { id: "cabal", name: "Cabal", short: "CB", color: "#00609C" },
  { id: "maestro", name: "Maestro", short: "MA", color: "#00A2E5", logo: "/finance/maestro.svg" },
  { id: "other", name: "Otra red", short: "R", color: "#536175" },
];

export function luminance(hex: string) {
  const channel = (offset: number) => {
    const c = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return channel(1) * 0.2126 + channel(3) * 0.7152 + channel(5) * 0.0722;
}

// Choose the higher contrast foreground on a solid sRGB background.
export function readableText(hex: string) {
  return (luminance(hex) + 0.05) ** 2 > 0.0525 ? "#000000" : "#FFFFFF";
}

const savings = "Caja de ahorro";
const checking = "Cuenta corriente";
const wallet = "Billetera virtual";
const investment = "Inversión";
const crypto = "Criptomonedas";
const productsByKind = {
  bank: [savings, checking],
  wallet: [wallet],
  investment: [investment],
  cash: ["Efectivo"],
  other: ["Otra"],
};

function preset(
  id: string, name: string, short: string, kind: Institution["kind"],
  color: string, secondary: string, aliases: string[],
  options: Partial<Pick<Institution, "products" | "generic" | "logo" | "active" | "background">> = {},
): Institution {
  return {
    id, name, short, kind, color, secondary, aliases,
    textColor: readableText(color), background: "gradient", country: "AR", active: true,
    products: productsByKind[kind], ...options,
  };
}

export const institutions: readonly Institution[] = [
  preset("santander", "Santander", "S", "bank", "#EA1D25", "#A90016",
    ["Banco Santander", "Santander Río", "Santander Argentina", "Banco Santander Río", "Banco Santander Argentina"],
    { logo: "/finance/santander.svg" }),
  preset("mercado-pago", "Mercado Pago", "MP", "wallet", "#00BCFF", "#0A0080",
    ["MP", "MercadoPago", "Mercado Pago Argentina"], { logo: "/finance/mercado-pago.svg", products: [wallet, investment] }),
  preset("galicia", "Banco Galicia", "G", "bank", "#FA6400", "#CA3C08",
    ["Galicia", "Banco de Galicia", "Banco de Galicia y Buenos Aires"], { logo: "/finance/galicia.webp" }),
  preset("belo", "Belo", "B", "wallet", "#590DE5", "#3024B8", ["Belo App"],
    { logo: "/finance/belo.svg", products: [wallet, crypto] }),
  preset("uala", "Ualá", "U", "wallet", "#0054EA", "#022A9B", ["Ualá Bank"],
    { logo: "/finance/uala.png", products: [wallet, savings, investment] }),
  preset("efectivo", "Efectivo", "$", "cash", "#14815C", "#09533F", ["Billetes", "Cash"], { generic: true }),

  preset("nacion", "Banco Nación", "BNA", "bank", "#007894", "#00586D",
    ["BNA", "Banco de la Nación Argentina", "Banco Nación Argentina", "BNA+"]),
  preset("provincia", "Banco Provincia", "BP", "bank", "#279D2E", "#00642C",
    ["BAPRO", "Banco de la Provincia de Buenos Aires", "Banco Provincia de Buenos Aires", "Banco Provincia Buenos Aires"]),
  preset("ciudad", "Banco Ciudad", "BC", "bank", "#005BAA", "#003E83", ["Banco de la Ciudad de Buenos Aires"]),
  preset("bbva", "BBVA", "BB", "bank", "#072146", "#004481",
    ["BBVA Argentina", "Banco BBVA Argentina", "Banco Francés", "BBVA Francés"], { logo: "/finance/bbva.svg" }),
  preset("macro", "Banco Macro", "M", "bank", "#232B54", "#0057A4", ["Macro"]),
  preset("patagonia", "Banco Patagonia", "P", "bank", "#004987", "#002F5F", ["Patagonia"]),
  preset("supervielle", "Banco Supervielle", "SV", "bank", "#ED1C24", "#840041", ["Supervielle"]),
  preset("credicoop", "Banco Credicoop", "CC", "bank", "#615C50", "#39362F",
    ["Credicoop", "Banco Credicoop Cooperativo Limitado"]),
  preset("hipotecario", "Banco Hipotecario", "BH", "bank", "#F37422", "#BC4725", ["Hipotecario"]),
  preset("comafi", "Banco Comafi", "CO", "bank", "#007752", "#043E38", ["Comafi"]),
  preset("icbc", "ICBC", "IC", "bank", "#B81E2D", "#7A061A",
    ["Banco ICBC", "ICBC Argentina", "Industrial and Commercial Bank of China"], { logo: "/finance/icbc.png" }),
  preset("bpn", "Banco Provincia del Neuquén", "BPN", "bank", "#0060A8", "#003C73",
    ["BPN", "Banco del Neuquén", "Banco de la Provincia del Neuquén", "Banco Neuquén", "Mi BPN"]),
  preset("bancor", "Bancor", "BCR", "bank", "#005F5A", "#003E3D",
    ["Banco de Córdoba", "Banco de la Provincia de Córdoba", "Banco Córdoba"]),
  preset("municipal", "Banco Municipal de Rosario", "BMR", "bank", "#E30613", "#AB2F15",
    ["BMR", "Banco Municipal", "Municipal de Rosario"]),
  preset("brubank", "Brubank", "BR", "bank", "#614AD9", "#3819AE", ["Bru Bank"], { products: [savings, investment] }),
  preset("banco-del-sol", "Banco del Sol", "BS", "bank", "#FFCA05", "#EF992C", ["BDS"], { products: [savings] }),

  preset("naranja-x", "Naranja X", "NX", "wallet", "#FF6600", "#5200CC",
    ["NX", "Tarjeta Naranja", "NaranjaX"], { logo: "/finance/naranja-x.png", products: [wallet, savings, investment] }),
  preset("personal-pay", "Personal Pay", "PP", "wallet", "#5A50F9", "#371EBF", ["PersonalPay"], { products: [wallet, investment] }),
  preset("prex", "Prex", "PX", "wallet", "#7026DC", "#110027", ["Prex Argentina"]),
  preset("lemon", "Lemon", "L", "wallet", "#CFFF2E", "#00DF1A", ["Lemon Cash"], { products: [wallet, crypto] }),
  preset("cuenta-dni", "Cuenta DNI", "DN", "wallet", "#67BC45", "#16853D",
    ["Cuenta DNI Banco Provincia", "CuentaDNI"], { products: [wallet, savings] }),
  preset("modo", "MODO", "MO", "wallet", "#008859", "#006E63", ["MODO Argentina"]),
  preset("reba", "Reba", "RE", "wallet", "#3E247F", "#170E40", ["Rebanking"], { products: [wallet, savings] }),
  preset("astropay", "AstroPay", "AP", "wallet", "#01DBC0", "#053535", ["Astro Pay"]),
  preset("cocos", "Cocos", "C", "investment", "#0062E1", "#00397C",
    ["Cocos Capital"], { products: [investment, wallet] }),

  preset("iol", "IOL InvertirOnline", "IO", "investment", "#1243F1", "#00218E", ["IOL", "Invertir Online", "IOL Inversiones"]),
  preset("balanz", "Balanz", "BZ", "investment", "#0D2055", "#00243C", ["Balanz Capital"]),
  preset("bull-market", "Bull Market Brokers", "BMB", "investment", "#1E27F3", "#102243", ["BMB", "Bull Market"]),
  preset("binance", "Binance", "BI", "investment", "#F3BA2F", "#F8D33A", ["Binance Argentina"],
    { logo: "/finance/binance.svg", products: [crypto] }),
  preset("nexo", "Nexo", "NE", "investment", "#1865F2", "#0038A1", ["Buenbit", "Nexo Argentina"], { products: [crypto] }),
  preset("ripio", "Ripio", "RI", "investment", "#7908FF", "#3D1386", ["Ripio Wallet"], { products: [crypto, wallet] }),

  preset("caja-ahorro", savings, "CA", "bank", "#2563A8", "#123D72", ["Caja de ahorros"], { generic: true, products: [savings] }),
  preset("cuenta-corriente", checking, "CC", "bank", "#435677", "#24334E", ["Cta. corriente"], { generic: true, products: [checking] }),
  preset("dolares", "Cuenta en dólares", "US", "bank", "#187559", "#0A4938", ["USD", "Dólares"], { generic: true }),
  preset("ahorros", "Ahorros", "AH", "other", "#13767D", "#0B4C58", ["Ahorro"], { generic: true, products: ["Ahorros"] }),
  preset("inversion", investment, "IN", "investment", "#413CA6", "#282172", ["Inversiones"], { generic: true }),
  preset("plazo-fijo", "Plazo fijo", "PF", "investment", "#4D558B", "#2A3565", ["PF"], { generic: true, products: ["Plazo fijo"] }),
  preset("fci", "Fondo común de inversión", "FC", "investment", "#166A95", "#0C4668", ["FCI", "Fondos comunes de inversión"],
    { generic: true, products: ["Fondo común de inversión"] }),
  preset("cripto", crypto, "CR", "investment", "#A65B11", "#733408", ["Cripto", "Crypto"], { generic: true, products: [crypto] }),
  preset("other", "Otra cuenta personalizada", "•", "other", "#52607A", "#354059", ["Otra entidad", "Otra", "Personalizada"],
    { generic: true, background: "solid" }),
];

function words(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

const index = institutions.map((item) => {
  const names = [...new Set([item.name, ...item.aliases].map(words))];
  const keys = [words(item.id), ...names].map((name) => name.replaceAll(" ", ""));
  return { item, names, keys };
});

export function findInstitution(value = ""): Institution | undefined {
  const key = words(value).replaceAll(" ", "");
  return key ? index.find(({ keys }) => keys.includes(key))?.item : undefined;
}

export function searchInstitutions(query: string): readonly Institution[] {
  const key = words(query).replaceAll(" ", "");
  return index
    .filter(({ item, keys }) => item.active && keys.some((name) => name.includes(key)))
    .map(({ item }) => item);
}

// Prefer a qualified name (Banco Provincia del Neuquén) over a shorter name
// inside it (Banco Provincia). Internal ids alone aren't evidence in free text.
const issuerNames = index.filter(({ item }) => !item.generic)
  .flatMap(({ item, names }) => names.map((name) => ({ item, phrase: ` ${name} ` })))
  .sort((a, b) => b.phrase.length - a.phrase.length);

export function matchInstitution(value = ""): Institution | undefined {
  const exact = findInstitution(value);
  if (exact) return exact;
  const title = ` ${words(value)} `.replaceAll(" modo de ", " ");
  const match = issuerNames.find(({ phrase }) => title.includes(phrase));
  if (!match) return undefined;
  const rest = title.replaceAll(match.phrase, " ");
  if (issuerNames.some(({ item, phrase }) => item !== match.item && rest.includes(phrase))) return undefined;
  return match.item;
}
