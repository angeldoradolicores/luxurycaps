/** Las fotos viven en la tabla product_images: se ordenan y se devuelven como lista de URLs. */
export function imageUrls(product: { product_images?: { url: string; sort_order?: number | null }[] | null }): string[] {
  return (product.product_images ?? [])
    .slice()
    .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
    .map((img) => img.url)
}
