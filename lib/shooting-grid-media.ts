/** Reads legacy single drawings and native Plaquette multi-phase results. */
export function shootingGridImages(grid: { court_schema_url?: string | null; court_schema_data?: any }): string[] {
  const images = grid.court_schema_data?.schemaImages;
  const candidates = Array.isArray(images) && images.length ? images : [grid.court_schema_url];
  return [...new Set(candidates.filter((image): image is string => typeof image === 'string' && !!image))];
}
export function appendShootingGridSchemas(existing: any, incoming: any) {
  const previous = existing.court_schema_data?.schemaDataList || [];
  const group = incoming.schemaGroupId;
  const replacement = group ? previous.filter((schema: any) => schema.schemaGroupId === group) : [];
  const replacedImages = new Set(replacement.map((schema: any) => schema.imageData));
  const images = shootingGridImages(existing);
  const oldImages = images.filter(image => !replacedImages.has(image));
  const newImages = shootingGridImages({ court_schema_data: incoming });
  const imageIndex = images.findIndex(image => replacedImages.has(image));
  oldImages.splice(imageIndex < 0 ? oldImages.length : imageIndex, 0, ...newImages);

  const oldSchemas = replacement.length ? previous.filter((schema: any) => schema.schemaGroupId !== group) : [...previous];
  const schemaIndex = previous.findIndex((schema: any) => replacement.includes(schema));
  oldSchemas.splice(schemaIndex < 0 ? oldSchemas.length : schemaIndex, 0, ...(incoming.schemaDataList || []));
  return {
    ...(existing.court_schema_data || {}),
    ...incoming,
    schemaImages: oldImages,
    schemaDataList: oldSchemas,
  };
}

export function shootingGridSchemaForImage(grid: { court_schema_url?: string | null; court_schema_data?: any }, image: string): Record<string, unknown> | undefined {
  const data = grid.court_schema_data;
  const schemas: { imageData?: string; phases?: unknown[]; schemaGroupId?: string }[] = Array.isArray(data?.schemaDataList) ? data.schemaDataList : [];
  const exact = schemas.find(schema => schema?.imageData === image && schema.phases?.length);
  if (exact) return exact;
  const grouped = schemas.find(schema => schema?.imageData === image)?.schemaGroupId;
  if (grouped) {
    const groupSchema = schemas.find(schema => schema?.schemaGroupId === grouped && schema.phases?.length);
    if (groupSchema) return groupSchema;
  }
  if (shootingGridImages(grid).length === 1 && data?.phases?.length) return data;
}
