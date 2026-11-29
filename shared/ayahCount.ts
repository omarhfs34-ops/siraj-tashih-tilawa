type CountForms = { one: string; two: string; plural: string; single: string };

// مطابقة العدد والمعدود: واحد، ومثنى، وجمع للثلاثة إلى العشرة (بباقي القسمة على مئة)، ومفرد لما سواها
export function formatCount(count: number, forms: CountForms): string {
  if (count === 1) return forms.one;
  if (count === 2) return forms.two;
  const rest = count % 100;
  if (rest >= 3 && rest <= 10) return `${count} ${forms.plural}`;
  return `${count} ${forms.single}`;
}

export function formatAyahCount(count: number): string {
  return formatCount(count, { one: "آية واحدة", two: "آيتان", plural: "آيات", single: "آية" });
}

export function formatHarakatCount(count: number): string {
  return formatCount(count, { one: "حركة واحدة", two: "حركتان", plural: "حركات", single: "حركة" });
}

export function formatPlacesCount(count: number): string {
  return formatCount(count, { one: "موضع واحد", two: "موضعان", plural: "مواضع", single: "موضعًا" });
}
