const CHILDREN = {
  national: ['province'],
  province: ['diocese'],
  diocese: ['deanery', 'parish'],
};

export function canCreate(parentType, childType, { exempt = false } = {}) {
  // Exempt jurisdictions sit directly under the national level
  if (parentType === 'national' && childType === 'diocese') return exempt;
  return CHILDREN[parentType]?.includes(childType) ?? false;
}