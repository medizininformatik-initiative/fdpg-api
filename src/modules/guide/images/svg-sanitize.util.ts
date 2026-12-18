import { XMLParser, XMLValidator } from 'fast-xml-parser';
import * as sanitizeHtml from 'sanitize-html';

/**
 * SVG pictures of the guide, the data sources' notes and the guidance (FDPG-6, FDPG-28).
 *
 * An SVG is XML and can carry script, event handlers and references to other addresses. Uploads are not scanned
 * while the antivirus is off (`AV_ENABLED=false`), so every SVG is checked and cleaned here before it is stored:
 *
 * - it must be UTF-8, well-formed XML with exactly one root element, `<svg>`, and no document type declaration
 *   (no entities, so no entity expansion and no external entities);
 * - only static drawing elements and their presentation attributes are kept (allow-lists below). Script,
 *   `foreignObject`, `iframe`, `embed`, `object`, animation, external pictures and unknown elements are removed
 *   with their content;
 * - every `on*` attribute, every `javascript:`, `vbscript:` and `data:` value, every `href` that is not a
 *   `#fragment` and every `url()` that does not point to a `#fragment` are removed;
 * - a `<style>` element that imports, uses `url()` or another active CSS feature is removed.
 *
 * The cleaned document is checked again as XML; if that fails the file is refused.
 */

/** The drawing elements an SVG keeps. Names are case-sensitive in XML. */
const SVG_ALLOWED_ELEMENTS: readonly string[] = Object.freeze([
  'svg',
  'g',
  'defs',
  'symbol',
  'use',
  'title',
  'desc',
  'style',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'textPath',
  'linearGradient',
  'radialGradient',
  'stop',
  'pattern',
  'clipPath',
  'mask',
  'marker',
  'filter',
  'feBlend',
  'feColorMatrix',
  'feComponentTransfer',
  'feComposite',
  'feConvolveMatrix',
  'feDiffuseLighting',
  'feDisplacementMap',
  'feDistantLight',
  'feDropShadow',
  'feFlood',
  'feFuncA',
  'feFuncB',
  'feFuncG',
  'feFuncR',
  'feGaussianBlur',
  'feMerge',
  'feMergeNode',
  'feMorphology',
  'feOffset',
  'fePointLight',
  'feSpecularLighting',
  'feSpotLight',
  'feTile',
  'feTurbulence',
]);

/**
 * Elements removed together with everything inside them. Any other element that is not allowed (`a`, or an
 * editor's own element) is removed, but its allowed children stay.
 */
const SVG_DROPPED_WITH_CONTENT: readonly string[] = Object.freeze([
  'script',
  'foreignObject',
  'iframe',
  'embed',
  'object',
  'image',
  'feImage',
  'animate',
  'animateMotion',
  'animateTransform',
  'set',
  'discard',
  'metadata',
  'handler',
  'listener',
  'noscript',
]);

/** The attributes an SVG element keeps: geometry, paint, text, filters and references. Never an `on*`. */
const SVG_ALLOWED_ATTRIBUTES: readonly string[] = Object.freeze([
  // Document and references
  'xmlns',
  'xmlns:xlink',
  'version',
  'baseProfile',
  'id',
  'class',
  'style',
  'lang',
  'xml:lang',
  'xml:space',
  'href',
  'xlink:href',
  'xlink:title',
  'type',
  'media',
  // Geometry
  'viewBox',
  'preserveAspectRatio',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'fx',
  'fy',
  'fr',
  'width',
  'height',
  'd',
  'points',
  'pathLength',
  'transform',
  'transform-origin',
  // Paint servers, clipping, masks, markers
  'gradientUnits',
  'gradientTransform',
  'spreadMethod',
  'offset',
  'stop-color',
  'stop-opacity',
  'patternUnits',
  'patternContentUnits',
  'patternTransform',
  'clipPathUnits',
  'maskUnits',
  'maskContentUnits',
  'markerUnits',
  'markerWidth',
  'markerHeight',
  'refX',
  'refY',
  'orient',
  // Text
  'dx',
  'dy',
  'rotate',
  'textLength',
  'lengthAdjust',
  'startOffset',
  'method',
  'spacing',
  'side',
  'text-anchor',
  'dominant-baseline',
  'alignment-baseline',
  'baseline-shift',
  'font-family',
  'font-size',
  'font-size-adjust',
  'font-stretch',
  'font-style',
  'font-variant',
  'font-weight',
  'letter-spacing',
  'word-spacing',
  'text-decoration',
  'writing-mode',
  'direction',
  'unicode-bidi',
  // Presentation
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-opacity',
  'opacity',
  'color',
  'display',
  'visibility',
  'overflow',
  'clip',
  'clip-path',
  'clip-rule',
  'mask',
  'filter',
  'marker-start',
  'marker-mid',
  'marker-end',
  'paint-order',
  'vector-effect',
  'shape-rendering',
  'text-rendering',
  'image-rendering',
  'color-interpolation',
  'color-interpolation-filters',
  'color-rendering',
  'flood-color',
  'flood-opacity',
  'lighting-color',
  'mix-blend-mode',
  'isolation',
  // Filter primitives
  'filterUnits',
  'primitiveUnits',
  'in',
  'in2',
  'result',
  'stdDeviation',
  'mode',
  'values',
  'tableValues',
  'slope',
  'intercept',
  'amplitude',
  'exponent',
  'operator',
  'k1',
  'k2',
  'k3',
  'k4',
  'kernelMatrix',
  'kernelUnitLength',
  'order',
  'divisor',
  'bias',
  'targetX',
  'targetY',
  'edgeMode',
  'preserveAlpha',
  'surfaceScale',
  'diffuseConstant',
  'specularConstant',
  'specularExponent',
  'scale',
  'xChannelSelector',
  'yChannelSelector',
  'radius',
  'baseFrequency',
  'numOctaves',
  'seed',
  'stitchTiles',
  'azimuth',
  'elevation',
  'pointsAtX',
  'pointsAtY',
  'pointsAtZ',
  'limitingConeAngle',
]);

const REFERENCE_ATTRIBUTES: ReadonlySet<string> = new Set(['href', 'xlink:href']);

/**
 * A value that would run or load something: a script or data address, or a CSS feature that does. A backslash is
 * refused too: CSS escapes could spell any of these in a way the patterns do not see.
 */
const ACTIVE_VALUE = /(?:javascript|vbscript|data):|expression\(|@import|behavior:|-moz-binding|\\/;

/** CSS in a `<style>` element that loads, imports or runs something, or hides it behind an escape. */
const ACTIVE_STYLE = /url\(|@import|expression\(|javascript:|vbscript:|behavior:|-moz-binding|\\/;

const URL_REFERENCE = /url\(\s*(['"]?)([^'")]*)\1\s*\)/gi;

/** Lower case, with white space and control characters removed, so `java\tscript:` is caught too. */
const compact = (value: string): string => value.replace(/[\s\u0000-\u001f\u007f]+/g, '').toLowerCase();

/** True when every `url(...)` of the value points to a fragment of the same document. */
const onlyFragmentUrls = (value: string): boolean => {
  const compacted = compact(value);
  const urlCount = (compacted.match(/url\(/g) ?? []).length;
  const fragmentCount = [...value.matchAll(URL_REFERENCE)].filter(([, , target]) =>
    target.trim().startsWith('#'),
  ).length;
  return urlCount === fragmentCount;
};

const isSafeAttribute = (name: string, value: string): boolean => {
  if (/^on/i.test(name)) {
    return false;
  }
  if (REFERENCE_ATTRIBUTES.has(name)) {
    return value.trim().startsWith('#') && !ACTIVE_VALUE.test(compact(value));
  }
  return !ACTIVE_VALUE.test(compact(value)) && onlyFragmentUrls(value);
};

const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  parser: { xmlMode: true },
  allowedTags: [...SVG_ALLOWED_ELEMENTS],
  allowedAttributes: { '*': [...SVG_ALLOWED_ATTRIBUTES] },
  // Fragment references carry no scheme; anything with one is dropped.
  allowedSchemes: [],
  allowedSchemesByTag: {},
  allowedSchemesAppliedToAttributes: ['href', 'xlink:href'],
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  nonTextTags: [...SVG_DROPPED_WITH_CONTENT],
  // `style` is allowed on purpose: a `<style>` that loads or runs anything is removed by the filter below.
  allowVulnerableTags: true,
  transformTags: {
    '*': (tagName, attribs) => ({
      tagName,
      attribs: Object.fromEntries(Object.entries(attribs).filter(([name, value]) => isSafeAttribute(name, value))),
    }),
  },
  exclusiveFilter: (frame) => frame.tag === 'style' && ACTIVE_STYLE.test(compact(frame.text ?? '')),
};

const UTF8_BOM = '﻿';

/** The text of a UTF-8 file, or `undefined` for bytes that are not valid UTF-8. */
const decodeUtf8 = (buffer: Uint8Array): string | undefined => {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return text.startsWith(UTF8_BOM) ? text.slice(UTF8_BOM.length) : text;
  } catch {
    return undefined;
  }
};

const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: true, commentPropName: '#comment' });

/** True when the text is well-formed XML whose only root element is `<svg>`, without a document type declaration. */
const isSvgText = (text: string): boolean => {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith('<') || /<!DOCTYPE|<!ENTITY/i.test(text)) {
    return false;
  }
  if (XMLValidator.validate(text) !== true) {
    return false;
  }
  try {
    const nodes = parser.parse(text) as Record<string, unknown>[];
    const roots = nodes
      .flatMap((node) => Object.keys(node))
      .filter((name) => name !== ':@' && name !== '#comment' && name !== '#text' && !name.startsWith('?'));
    return roots.length === 1 && roots[0] === 'svg';
  } catch {
    return false;
  }
};

/** True when the bytes are an SVG document: UTF-8, well-formed XML, root element `<svg>`, no DOCTYPE. */
export const isSvgDocument = (buffer: Uint8Array | undefined | null): boolean => {
  if (!buffer?.length) {
    return false;
  }
  const text = decodeUtf8(buffer);
  return text !== undefined && isSvgText(text);
};

/**
 * The SVG with everything active removed, as UTF-8, or `undefined` when the file is not an SVG document or the
 * cleaned result is not one.
 */
export const sanitizeSvg = (buffer: Uint8Array | undefined | null): Buffer | undefined => {
  if (!isSvgDocument(buffer)) {
    return undefined;
  }
  const cleaned = sanitizeHtml(decodeUtf8(buffer), SANITIZE_OPTIONS);
  return isSvgText(cleaned) ? Buffer.from(cleaned, 'utf-8') : undefined;
};
