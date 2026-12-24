export function removeBlogImages(content: string) {
  return content
    .replace(/<figure\b[^>]*>[\s\S]*?<\/figure>/gi, figure =>
      /<(?:img|picture|svg)\b/i.test(figure) ? '' : figure
    )
    .replace(/<picture\b[^>]*>[\s\S]*?<\/picture>/gi, '')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, '')
    .replace(/<img\b[^>]*\/?>/gi, '');
}
