/** Which text a picture belongs to (FDPG-6, FDPG-28). It decides who may upload and who may read the picture. */
export enum TextImageKind {
  /** A picture of the guide page (page 2). Admin uploads it; researchers see it once a released version shows it. */
  Guide = 'GUIDE',
  /** A picture of a Method A data source's guidance for researchers (page 3). */
  VariableGuidance = 'VARIABLE_GUIDANCE',
  /**
   * A picture of a data source's notes on the guide page (page 2), kept in its form editor (FDPG-6). Researchers see
   * it once a released form version shows it.
   */
  FormNotes = 'FORM_NOTES',
}

/** Limits of the pictures, checked on the server. */
export const TEXT_IMAGE_LIMITS = {
  /** Characters of one alternative text, as in the prototype. */
  altText: 250,
  /** Pictures in one data source's guidance. */
  guidanceImages: 20,
} as const;

/** Why an upload of a picture is refused. */
export enum TextImageErrorCode {
  /** The file is not PNG or JPEG by its first bytes, nor an SVG document, whatever its name or declared type says. */
  UnsupportedType = 'TEXT_IMAGE_UNSUPPORTED_TYPE',
  /** No file in the request. */
  NoFile = 'TEXT_IMAGE_NO_FILE',
}
