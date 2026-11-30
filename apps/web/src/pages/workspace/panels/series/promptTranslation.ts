export function validatePromptTranslation(source: string, translation: string): boolean {
  if (!translation.trim()) return false;
  const references = (value: string) => (value.match(/\{\{ref\s+\d+\}\}/g) ?? []).sort().join("|");
  return references(source) === references(translation);
}
