// Numeric result types used only in the upstream enum normalizers.
// There is no runtime module. Any SDK call must fail at build time.
export type FieldType = import('./upstream/common/enums/field-type.enum.js').FieldType;
export type LinkedIdType = import('./upstream/common/enums/linked-id-type.enum.js').LinkedIdType;
