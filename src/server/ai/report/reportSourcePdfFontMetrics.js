import 'server-only';

/*!
 * @license BSD-3-Clause
 * Copyright (c) 2000-2024, ReportLab Inc.
 * All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without modification,
 * are permitted provided that the following conditions are met:
 *
 * - Redistributions of source code must retain the above copyright notice,
 *   this list of conditions and the following disclaimer.
 * - Redistributions in binary form must reproduce the above copyright notice,
 *   this list of conditions and the following disclaimer in the documentation
 *   and/or other materials provided with the distribution.
 * - Neither the name of the company nor the names of its contributors may be
 *   used to endorse or promote products derived from this software without
 *   specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED.
 * IN NO EVENT SHALL THE OFFICERS OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT,
 * INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED
 * TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS;
 * OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER
 * IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING
 * IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF
 * SUCH DAMAGE.
 *
 */

// ReportLab 4.4.9 pdfbase._fontdata verileri glif adı ve 1/1000 em genişliği olarak düzenlendi.
const LATIN_GLYPHS = [
  'A', 'AE', 'Aacute', 'Acircumflex', 'Adieresis', 'Agrave', 'Aring', 'Atilde',
  'B', 'C', 'Ccedilla', 'D', 'E', 'Eacute', 'Ecircumflex', 'Edieresis',
  'Egrave', 'Eth', 'Euro', 'F', 'G', 'H', 'I', 'Iacute',
  'Icircumflex', 'Idieresis', 'Igrave', 'J', 'K', 'L', 'Lslash', 'M',
  'N', 'Ntilde', 'O', 'OE', 'Oacute', 'Ocircumflex', 'Odieresis', 'Ograve',
  'Oslash', 'Otilde', 'P', 'Q', 'R', 'S', 'Scaron', 'T',
  'Thorn', 'U', 'Uacute', 'Ucircumflex', 'Udieresis', 'Ugrave', 'V', 'W',
  'X', 'Y', 'Yacute', 'Ydieresis', 'Z', 'Zcaron', 'a', 'aacute',
  'acircumflex', 'acute', 'adieresis', 'ae', 'agrave', 'ampersand', 'aring', 'asciicircum',
  'asciitilde', 'asterisk', 'at', 'atilde', 'b', 'backslash', 'bar', 'braceleft',
  'braceright', 'bracketleft', 'bracketright', 'breve', 'brokenbar', 'bullet', 'c', 'caron',
  'ccedilla', 'cedilla', 'cent', 'circumflex', 'colon', 'comma', 'copyright', 'currency',
  'd', 'dagger', 'daggerdbl', 'degree', 'dieresis', 'divide', 'dollar', 'dotaccent',
  'dotlessi', 'e', 'eacute', 'ecircumflex', 'edieresis', 'egrave', 'eight', 'ellipsis',
  'emdash', 'endash', 'equal', 'eth', 'exclam', 'exclamdown', 'f', 'fi',
  'five', 'fl', 'florin', 'four', 'fraction', 'g', 'germandbls', 'grave',
  'greater', 'guillemotleft', 'guillemotright', 'guilsinglleft', 'guilsinglright', 'h', 'hungarumlaut', 'hyphen',
  'i', 'iacute', 'icircumflex', 'idieresis', 'igrave', 'j', 'k', 'l',
  'less', 'logicalnot', 'lslash', 'm', 'macron', 'minus', 'mu', 'multiply',
  'n', 'nine', 'ntilde', 'numbersign', 'o', 'oacute', 'ocircumflex', 'odieresis',
  'oe', 'ogonek', 'ograve', 'one', 'onehalf', 'onequarter', 'onesuperior', 'ordfeminine',
  'ordmasculine', 'oslash', 'otilde', 'p', 'paragraph', 'parenleft', 'parenright', 'percent',
  'period', 'periodcentered', 'perthousand', 'plus', 'plusminus', 'q', 'question', 'questiondown',
  'quotedbl', 'quotedblbase', 'quotedblleft', 'quotedblright', 'quoteleft', 'quoteright', 'quotesinglbase', 'quotesingle',
  'r', 'registered', 'ring', 's', 'scaron', 'section', 'semicolon', 'seven',
  'six', 'slash', 'space', 'sterling', 't', 'thorn', 'three', 'threequarters',
  'threesuperior', 'tilde', 'trademark', 'two', 'twosuperior', 'u', 'uacute', 'ucircumflex',
  'udieresis', 'ugrave', 'underscore', 'v', 'w', 'x', 'y', 'yacute',
  'ydieresis', 'yen', 'z', 'zcaron', 'zero'
];

function glyphWidths(names, widths) {
  return new Map(names.map((name, index) => [name, widths[index]]));
}

const COURIER_WIDTHS = new Map(LATIN_GLYPHS.map((name) => [name, 600]));
const WIDTHS = new Map([
  ['Courier', COURIER_WIDTHS],
  ['Courier-Bold', COURIER_WIDTHS],
  ['Courier-Oblique', COURIER_WIDTHS],
  ['Courier-BoldOblique', COURIER_WIDTHS],
  ['Helvetica', glyphWidths(LATIN_GLYPHS, [
    667, 1000, 667, 667, 667, 667, 667, 667, 667, 722, 722, 722, 667, 667, 667, 667,
    667, 722, 556, 611, 778, 722, 278, 278, 278, 278, 278, 500, 667, 556, 556, 833,
    722, 722, 778, 1000, 778, 778, 778, 778, 778, 778, 667, 778, 722, 667, 667, 611,
    667, 722, 722, 722, 722, 722, 667, 944, 667, 667, 667, 667, 611, 611, 556, 556,
    556, 333, 556, 889, 556, 667, 556, 469, 584, 389, 1015, 556, 556, 278, 260, 334,
    334, 278, 278, 333, 260, 350, 500, 333, 500, 333, 556, 333, 278, 278, 737, 556,
    556, 556, 556, 400, 333, 584, 556, 333, 278, 556, 556, 556, 556, 556, 556, 1000,
    1000, 556, 584, 556, 278, 333, 278, 500, 556, 500, 556, 556, 167, 556, 611, 333,
    584, 556, 556, 333, 333, 556, 333, 333, 222, 278, 278, 278, 278, 222, 500, 222,
    584, 584, 222, 833, 333, 584, 556, 584, 556, 556, 556, 556, 556, 556, 556, 556,
    944, 333, 556, 556, 834, 834, 333, 370, 365, 611, 556, 556, 537, 333, 333, 889,
    278, 278, 1000, 584, 584, 556, 556, 611, 355, 333, 333, 333, 222, 222, 222, 191,
    333, 737, 333, 500, 500, 556, 278, 556, 556, 278, 278, 556, 278, 556, 556, 834,
    333, 333, 1000, 556, 333, 556, 556, 556, 556, 556, 556, 500, 722, 500, 500, 500,
    500, 556, 500, 500, 556
  ])],
  ['Helvetica-Bold', glyphWidths(LATIN_GLYPHS, [
    722, 1000, 722, 722, 722, 722, 722, 722, 722, 722, 722, 722, 667, 667, 667, 667,
    667, 722, 556, 611, 778, 722, 278, 278, 278, 278, 278, 556, 722, 611, 611, 833,
    722, 722, 778, 1000, 778, 778, 778, 778, 778, 778, 667, 778, 722, 667, 667, 611,
    667, 722, 722, 722, 722, 722, 667, 944, 667, 667, 667, 667, 611, 611, 556, 556,
    556, 333, 556, 889, 556, 722, 556, 584, 584, 389, 975, 556, 611, 278, 280, 389,
    389, 333, 333, 333, 280, 350, 556, 333, 556, 333, 556, 333, 333, 278, 737, 556,
    611, 556, 556, 400, 333, 584, 556, 333, 278, 556, 556, 556, 556, 556, 556, 1000,
    1000, 556, 584, 611, 333, 333, 333, 611, 556, 611, 556, 556, 167, 611, 611, 333,
    584, 556, 556, 333, 333, 611, 333, 333, 278, 278, 278, 278, 278, 278, 556, 278,
    584, 584, 278, 889, 333, 584, 611, 584, 611, 556, 611, 556, 611, 611, 611, 611,
    944, 333, 611, 556, 834, 834, 333, 370, 365, 611, 611, 611, 556, 333, 333, 889,
    278, 278, 1000, 584, 584, 611, 611, 611, 474, 500, 500, 500, 278, 278, 278, 238,
    389, 737, 333, 556, 556, 556, 333, 556, 556, 278, 278, 556, 333, 611, 556, 834,
    333, 333, 1000, 556, 333, 611, 611, 611, 611, 611, 556, 556, 778, 556, 556, 556,
    556, 556, 500, 500, 556
  ])],
  ['Times-Roman', glyphWidths(LATIN_GLYPHS, [
    722, 889, 722, 722, 722, 722, 722, 722, 667, 667, 667, 722, 611, 611, 611, 611,
    611, 722, 500, 556, 722, 722, 333, 333, 333, 333, 333, 389, 722, 611, 611, 889,
    722, 722, 722, 889, 722, 722, 722, 722, 722, 722, 556, 722, 667, 556, 556, 611,
    556, 722, 722, 722, 722, 722, 722, 944, 722, 722, 722, 722, 611, 611, 444, 444,
    444, 333, 444, 667, 444, 778, 444, 469, 541, 500, 921, 444, 500, 278, 200, 480,
    480, 333, 333, 333, 200, 350, 444, 333, 444, 333, 500, 333, 278, 250, 760, 500,
    500, 500, 500, 400, 333, 564, 500, 333, 278, 444, 444, 444, 444, 444, 500, 1000,
    1000, 500, 564, 500, 333, 333, 333, 556, 500, 556, 500, 500, 167, 500, 500, 333,
    564, 500, 500, 333, 333, 500, 333, 333, 278, 278, 278, 278, 278, 278, 500, 278,
    564, 564, 278, 778, 333, 564, 500, 564, 500, 500, 500, 500, 500, 500, 500, 500,
    722, 333, 500, 500, 750, 750, 300, 276, 310, 500, 500, 500, 453, 333, 333, 833,
    250, 250, 1000, 564, 564, 500, 444, 444, 408, 444, 444, 444, 333, 333, 333, 180,
    333, 760, 333, 389, 389, 500, 278, 500, 500, 278, 250, 500, 278, 500, 500, 750,
    300, 333, 980, 500, 300, 500, 500, 500, 500, 500, 500, 500, 722, 500, 500, 500,
    500, 500, 444, 444, 500
  ])],
  ['Times-Bold', glyphWidths(LATIN_GLYPHS, [
    722, 1000, 722, 722, 722, 722, 722, 722, 667, 722, 722, 722, 667, 667, 667, 667,
    667, 722, 500, 611, 778, 778, 389, 389, 389, 389, 389, 500, 778, 667, 667, 944,
    722, 722, 778, 1000, 778, 778, 778, 778, 778, 778, 611, 778, 722, 556, 556, 667,
    611, 722, 722, 722, 722, 722, 722, 1000, 722, 722, 722, 722, 667, 667, 500, 500,
    500, 333, 500, 722, 500, 833, 500, 581, 520, 500, 930, 500, 556, 278, 220, 394,
    394, 333, 333, 333, 220, 350, 444, 333, 444, 333, 500, 333, 333, 250, 747, 500,
    556, 500, 500, 400, 333, 570, 500, 333, 278, 444, 444, 444, 444, 444, 500, 1000,
    1000, 500, 570, 500, 333, 333, 333, 556, 500, 556, 500, 500, 167, 500, 556, 333,
    570, 500, 500, 333, 333, 556, 333, 333, 278, 278, 278, 278, 278, 333, 556, 278,
    570, 570, 278, 833, 333, 570, 556, 570, 556, 500, 556, 500, 500, 500, 500, 500,
    722, 333, 500, 500, 750, 750, 300, 300, 330, 500, 500, 556, 540, 333, 333, 1000,
    250, 250, 1000, 570, 570, 556, 500, 500, 555, 500, 500, 500, 333, 333, 333, 278,
    444, 747, 333, 389, 389, 500, 333, 500, 500, 278, 250, 500, 333, 556, 500, 750,
    300, 333, 1000, 500, 300, 556, 556, 556, 556, 556, 500, 500, 722, 500, 500, 500,
    500, 500, 444, 444, 500
  ])],
  ['Times-Italic', glyphWidths(LATIN_GLYPHS, [
    611, 889, 611, 611, 611, 611, 611, 611, 611, 667, 667, 722, 611, 611, 611, 611,
    611, 722, 500, 611, 722, 722, 333, 333, 333, 333, 333, 444, 667, 556, 556, 833,
    667, 667, 722, 944, 722, 722, 722, 722, 722, 722, 611, 722, 611, 500, 500, 556,
    611, 722, 722, 722, 722, 722, 611, 833, 611, 556, 556, 556, 556, 556, 500, 500,
    500, 333, 500, 667, 500, 778, 500, 422, 541, 500, 920, 500, 500, 278, 275, 400,
    400, 389, 389, 333, 275, 350, 444, 333, 444, 333, 500, 333, 333, 250, 760, 500,
    500, 500, 500, 400, 333, 675, 500, 333, 278, 444, 444, 444, 444, 444, 500, 889,
    889, 500, 675, 500, 333, 389, 278, 500, 500, 500, 500, 500, 167, 500, 500, 333,
    675, 500, 500, 333, 333, 500, 333, 333, 278, 278, 278, 278, 278, 278, 444, 278,
    675, 675, 278, 722, 333, 675, 500, 675, 500, 500, 500, 500, 500, 500, 500, 500,
    667, 333, 500, 500, 750, 750, 300, 276, 310, 500, 500, 500, 523, 333, 333, 833,
    250, 250, 1000, 675, 675, 500, 500, 500, 420, 556, 556, 556, 333, 333, 333, 214,
    389, 760, 333, 389, 389, 500, 333, 500, 500, 278, 250, 500, 278, 500, 500, 750,
    300, 333, 980, 500, 300, 500, 500, 500, 500, 500, 500, 444, 667, 444, 444, 444,
    444, 500, 389, 389, 500
  ])],
  ['Times-BoldItalic', glyphWidths(LATIN_GLYPHS, [
    667, 944, 667, 667, 667, 667, 667, 667, 667, 667, 667, 722, 667, 667, 667, 667,
    667, 722, 500, 667, 722, 778, 389, 389, 389, 389, 389, 500, 667, 611, 611, 889,
    722, 722, 722, 944, 722, 722, 722, 722, 722, 722, 611, 722, 667, 556, 556, 611,
    611, 722, 722, 722, 722, 722, 667, 889, 667, 611, 611, 611, 611, 611, 500, 500,
    500, 333, 500, 722, 500, 778, 500, 570, 570, 500, 832, 500, 500, 278, 220, 348,
    348, 333, 333, 333, 220, 350, 444, 333, 444, 333, 500, 333, 333, 250, 747, 500,
    500, 500, 500, 400, 333, 570, 500, 333, 278, 444, 444, 444, 444, 444, 500, 1000,
    1000, 500, 570, 500, 389, 389, 333, 556, 500, 556, 500, 500, 167, 500, 500, 333,
    570, 500, 500, 333, 333, 556, 333, 333, 278, 278, 278, 278, 278, 278, 500, 278,
    570, 606, 278, 778, 333, 606, 576, 570, 556, 500, 556, 500, 500, 500, 500, 500,
    722, 333, 500, 500, 750, 750, 300, 266, 300, 500, 500, 500, 500, 333, 333, 833,
    250, 250, 1000, 570, 570, 500, 500, 500, 555, 500, 500, 500, 333, 333, 333, 278,
    389, 747, 333, 389, 389, 500, 333, 500, 500, 278, 250, 500, 278, 500, 500, 750,
    300, 333, 1000, 500, 300, 556, 556, 556, 556, 556, 500, 444, 667, 500, 444, 444,
    444, 500, 389, 389, 500
  ])]
]);
WIDTHS.set('Helvetica-Oblique', WIDTHS.get('Helvetica'));
WIDTHS.set('Helvetica-BoldOblique', WIDTHS.get('Helvetica-Bold'));
WIDTHS.set('Symbol', glyphWidths([
  'Alpha', 'Beta', 'Chi', 'Delta', 'Epsilon', 'Eta', 'Euro', 'Gamma',
  'Ifraktur', 'Iota', 'Kappa', 'Lambda', 'Mu', 'Nu', 'Omega', 'Omicron',
  'Phi', 'Pi', 'Psi', 'Rfraktur', 'Rho', 'Sigma', 'Tau', 'Theta',
  'Upsilon', 'Upsilon1', 'Xi', 'Zeta', 'aleph', 'alpha', 'ampersand', 'angle',
  'angleleft', 'angleright', 'apple', 'approxequal', 'arrowboth', 'arrowdblboth', 'arrowdbldown', 'arrowdblleft',
  'arrowdblright', 'arrowdblup', 'arrowdown', 'arrowhorizex', 'arrowleft', 'arrowright', 'arrowup', 'arrowvertex',
  'asteriskmath', 'bar', 'beta', 'braceex', 'braceleft', 'braceleftbt', 'braceleftmid', 'bracelefttp',
  'braceright', 'bracerightbt', 'bracerightmid', 'bracerighttp', 'bracketleft', 'bracketleftbt', 'bracketleftex', 'bracketlefttp',
  'bracketright', 'bracketrightbt', 'bracketrightex', 'bracketrighttp', 'bullet', 'carriagereturn', 'chi', 'circlemultiply',
  'circleplus', 'club', 'colon', 'comma', 'congruent', 'copyrightsans', 'copyrightserif', 'degree',
  'delta', 'diamond', 'divide', 'dotmath', 'eight', 'element', 'ellipsis', 'emptyset',
  'epsilon', 'equal', 'equivalence', 'eta', 'exclam', 'existential', 'five', 'florin',
  'four', 'fraction', 'gamma', 'gradient', 'greater', 'greaterequal', 'heart', 'infinity',
  'integral', 'integralbt', 'integralex', 'integraltp', 'intersection', 'iota', 'kappa', 'lambda',
  'less', 'lessequal', 'logicaland', 'logicalnot', 'logicalor', 'lozenge', 'minus', 'minute',
  'mu', 'multiply', 'nine', 'notelement', 'notequal', 'notsubset', 'nu', 'numbersign',
  'omega', 'omega1', 'omicron', 'one', 'parenleft', 'parenleftbt', 'parenleftex', 'parenlefttp',
  'parenright', 'parenrightbt', 'parenrightex', 'parenrighttp', 'partialdiff', 'percent', 'period', 'perpendicular',
  'phi', 'phi1', 'pi', 'plus', 'plusminus', 'product', 'propersubset', 'propersuperset',
  'proportional', 'psi', 'question', 'radical', 'radicalex', 'reflexsubset', 'reflexsuperset', 'registersans',
  'registerserif', 'rho', 'second', 'semicolon', 'seven', 'sigma', 'sigma1', 'similar',
  'six', 'slash', 'space', 'spade', 'suchthat', 'summation', 'tau', 'therefore',
  'theta', 'theta1', 'three', 'trademarksans', 'trademarkserif', 'two', 'underscore', 'union',
  'universal', 'upsilon', 'weierstrass', 'xi', 'zero', 'zeta'
], [
  722, 667, 722, 612, 611, 722, 750, 603, 686, 333, 722, 686, 889, 722, 768, 722,
  763, 768, 795, 795, 556, 592, 611, 741, 690, 620, 645, 611, 823, 631, 778, 768,
  329, 329, 790, 549, 1042, 1042, 603, 987, 987, 603, 603, 1000, 987, 987, 603, 603,
  500, 200, 549, 494, 480, 494, 494, 494, 480, 494, 494, 494, 333, 384, 384, 384,
  333, 384, 384, 384, 460, 658, 549, 768, 768, 753, 278, 250, 549, 790, 790, 400,
  494, 753, 549, 250, 500, 713, 1000, 823, 439, 549, 549, 603, 333, 549, 500, 500,
  500, 167, 411, 713, 549, 549, 753, 713, 274, 686, 686, 686, 768, 329, 549, 549,
  549, 549, 603, 713, 603, 494, 549, 247, 576, 549, 500, 713, 549, 713, 521, 500,
  686, 713, 549, 500, 333, 384, 384, 384, 333, 384, 384, 384, 494, 833, 250, 658,
  521, 603, 549, 549, 549, 823, 713, 713, 713, 686, 444, 549, 500, 713, 713, 790,
  790, 549, 411, 278, 500, 603, 439, 549, 500, 278, 250, 753, 439, 713, 439, 863,
  521, 631, 500, 786, 890, 500, 500, 768, 713, 576, 987, 493, 500, 494
]));
WIDTHS.set('ZapfDingbats', glyphWidths([
  'a1', 'a10', 'a100', 'a101', 'a102', 'a103', 'a104', 'a105',
  'a106', 'a107', 'a108', 'a109', 'a11', 'a110', 'a111', 'a112',
  'a117', 'a118', 'a119', 'a12', 'a120', 'a121', 'a122', 'a123',
  'a124', 'a125', 'a126', 'a127', 'a128', 'a129', 'a13', 'a130',
  'a131', 'a132', 'a133', 'a134', 'a135', 'a136', 'a137', 'a138',
  'a139', 'a14', 'a140', 'a141', 'a142', 'a143', 'a144', 'a145',
  'a146', 'a147', 'a148', 'a149', 'a15', 'a150', 'a151', 'a152',
  'a153', 'a154', 'a155', 'a156', 'a157', 'a158', 'a159', 'a16',
  'a160', 'a161', 'a162', 'a163', 'a164', 'a165', 'a166', 'a167',
  'a168', 'a169', 'a17', 'a170', 'a171', 'a172', 'a173', 'a174',
  'a175', 'a176', 'a177', 'a178', 'a179', 'a18', 'a180', 'a181',
  'a182', 'a183', 'a184', 'a185', 'a186', 'a187', 'a188', 'a189',
  'a19', 'a190', 'a191', 'a192', 'a193', 'a194', 'a195', 'a196',
  'a197', 'a198', 'a199', 'a2', 'a20', 'a200', 'a201', 'a202',
  'a203', 'a204', 'a205', 'a206', 'a21', 'a22', 'a23', 'a24',
  'a25', 'a26', 'a27', 'a28', 'a29', 'a3', 'a30', 'a31',
  'a32', 'a33', 'a34', 'a35', 'a36', 'a37', 'a38', 'a39',
  'a4', 'a40', 'a41', 'a42', 'a43', 'a44', 'a45', 'a46',
  'a47', 'a48', 'a49', 'a5', 'a50', 'a51', 'a52', 'a53',
  'a54', 'a55', 'a56', 'a57', 'a58', 'a59', 'a6', 'a60',
  'a61', 'a62', 'a63', 'a64', 'a65', 'a66', 'a67', 'a68',
  'a69', 'a7', 'a70', 'a71', 'a72', 'a73', 'a74', 'a75',
  'a76', 'a77', 'a78', 'a79', 'a8', 'a81', 'a82', 'a83',
  'a84', 'a85', 'a86', 'a87', 'a88', 'a89', 'a9', 'a90',
  'a91', 'a92', 'a93', 'a94', 'a95', 'a96', 'a97', 'a98',
  'a99', 'space'
], [
  974, 692, 668, 732, 544, 544, 910, 911, 667, 760, 760, 626, 960, 694, 595, 776,
  690, 791, 790, 939, 788, 788, 788, 788, 788, 788, 788, 788, 788, 788, 549, 788,
  788, 788, 788, 788, 788, 788, 788, 788, 788, 855, 788, 788, 788, 788, 788, 788,
  788, 788, 788, 788, 911, 788, 788, 788, 788, 788, 788, 788, 788, 788, 788, 933,
  894, 838, 924, 1016, 458, 924, 918, 927, 928, 928, 945, 834, 873, 828, 924, 917,
  930, 931, 463, 883, 836, 974, 867, 696, 874, 760, 946, 865, 967, 831, 873, 927,
  755, 970, 918, 748, 836, 771, 888, 748, 771, 888, 867, 961, 846, 696, 874, 974,
  762, 759, 509, 410, 762, 761, 571, 677, 763, 760, 759, 754, 786, 980, 788, 788,
  790, 793, 794, 816, 823, 789, 841, 823, 719, 833, 816, 831, 923, 744, 723, 749,
  790, 792, 695, 789, 776, 768, 792, 759, 707, 708, 682, 701, 826, 815, 494, 789,
  789, 707, 687, 696, 689, 786, 787, 713, 791, 552, 785, 791, 873, 761, 762, 759,
  892, 892, 788, 784, 537, 438, 138, 277, 415, 509, 410, 234, 234, 390, 577, 390,
  276, 276, 317, 317, 334, 334, 392, 392, 668, 278
]));

// Kodlama vektörleri 32. karakter kodundan başlar; önceki kodlara glif atanmaz.
const ENCODINGS = new Map([
  ['StandardEncoding', [
    'space', 'exclam', 'quotedbl', 'numbersign', 'dollar', 'percent', 'ampersand', 'quoteright',
    'parenleft', 'parenright', 'asterisk', 'plus', 'comma', 'hyphen', 'period', 'slash',
    'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven',
    'eight', 'nine', 'colon', 'semicolon', 'less', 'equal', 'greater', 'question',
    'at', 'A', 'B', 'C', 'D', 'E', 'F', 'G',
    'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O',
    'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W',
    'X', 'Y', 'Z', 'bracketleft', 'backslash', 'bracketright', 'asciicircum', 'underscore',
    'quoteleft', 'a', 'b', 'c', 'd', 'e', 'f', 'g',
    'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o',
    'p', 'q', 'r', 's', 't', 'u', 'v', 'w',
    'x', 'y', 'z', 'braceleft', 'bar', 'braceright', 'asciitilde', null,
    null, null, null, null, null, null, null, null,
    null, null, null, null, null, null, null, null,
    null, null, null, null, null, null, null, null,
    null, null, null, null, null, null, null, null,
    null, 'exclamdown', 'cent', 'sterling', 'fraction', 'yen', 'florin', 'section',
    'currency', 'quotesingle', 'quotedblleft', 'guillemotleft', 'guilsinglleft', 'guilsinglright', 'fi', 'fl',
    null, 'endash', 'dagger', 'daggerdbl', 'periodcentered', null, 'paragraph', 'bullet',
    'quotesinglbase', 'quotedblbase', 'quotedblright', 'guillemotright', 'ellipsis', 'perthousand', null, 'questiondown',
    null, 'grave', 'acute', 'circumflex', 'tilde', 'macron', 'breve', 'dotaccent',
    'dieresis', null, 'ring', 'cedilla', null, 'hungarumlaut', 'ogonek', 'caron',
    'emdash', null, null, null, null, null, null, null,
    null, null, null, null, null, null, null, null,
    null, 'AE', null, 'ordfeminine', null, null, null, null,
    'Lslash', 'Oslash', 'OE', 'ordmasculine', null, null, null, null,
    null, 'ae', null, null, null, 'dotlessi', null, null,
    'lslash', 'oslash', 'oe', 'germandbls', null, null, null, null
  ]],
  ['WinAnsiEncoding', [
    'space', 'exclam', 'quotedbl', 'numbersign', 'dollar', 'percent', 'ampersand', 'quotesingle',
    'parenleft', 'parenright', 'asterisk', 'plus', 'comma', 'hyphen', 'period', 'slash',
    'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven',
    'eight', 'nine', 'colon', 'semicolon', 'less', 'equal', 'greater', 'question',
    'at', 'A', 'B', 'C', 'D', 'E', 'F', 'G',
    'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O',
    'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W',
    'X', 'Y', 'Z', 'bracketleft', 'backslash', 'bracketright', 'asciicircum', 'underscore',
    'grave', 'a', 'b', 'c', 'd', 'e', 'f', 'g',
    'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o',
    'p', 'q', 'r', 's', 't', 'u', 'v', 'w',
    'x', 'y', 'z', 'braceleft', 'bar', 'braceright', 'asciitilde', 'bullet',
    'Euro', 'bullet', 'quotesinglbase', 'florin', 'quotedblbase', 'ellipsis', 'dagger', 'daggerdbl',
    'circumflex', 'perthousand', 'Scaron', 'guilsinglleft', 'OE', 'bullet', 'Zcaron', 'bullet',
    'bullet', 'quoteleft', 'quoteright', 'quotedblleft', 'quotedblright', 'bullet', 'endash', 'emdash',
    'tilde', 'trademark', 'scaron', 'guilsinglright', 'oe', 'bullet', 'zcaron', 'Ydieresis',
    'space', 'exclamdown', 'cent', 'sterling', 'currency', 'yen', 'brokenbar', 'section',
    'dieresis', 'copyright', 'ordfeminine', 'guillemotleft', 'logicalnot', 'hyphen', 'registered', 'macron',
    'degree', 'plusminus', 'twosuperior', 'threesuperior', 'acute', 'mu', 'paragraph', 'periodcentered',
    'cedilla', 'onesuperior', 'ordmasculine', 'guillemotright', 'onequarter', 'onehalf', 'threequarters', 'questiondown',
    'Agrave', 'Aacute', 'Acircumflex', 'Atilde', 'Adieresis', 'Aring', 'AE', 'Ccedilla',
    'Egrave', 'Eacute', 'Ecircumflex', 'Edieresis', 'Igrave', 'Iacute', 'Icircumflex', 'Idieresis',
    'Eth', 'Ntilde', 'Ograve', 'Oacute', 'Ocircumflex', 'Otilde', 'Odieresis', 'multiply',
    'Oslash', 'Ugrave', 'Uacute', 'Ucircumflex', 'Udieresis', 'Yacute', 'Thorn', 'germandbls',
    'agrave', 'aacute', 'acircumflex', 'atilde', 'adieresis', 'aring', 'ae', 'ccedilla',
    'egrave', 'eacute', 'ecircumflex', 'edieresis', 'igrave', 'iacute', 'icircumflex', 'idieresis',
    'eth', 'ntilde', 'ograve', 'oacute', 'ocircumflex', 'otilde', 'odieresis', 'divide',
    'oslash', 'ugrave', 'uacute', 'ucircumflex', 'udieresis', 'yacute', 'thorn', 'ydieresis'
  ]],
  ['MacRomanEncoding', [
    'space', 'exclam', 'quotedbl', 'numbersign', 'dollar', 'percent', 'ampersand', 'quotesingle',
    'parenleft', 'parenright', 'asterisk', 'plus', 'comma', 'hyphen', 'period', 'slash',
    'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven',
    'eight', 'nine', 'colon', 'semicolon', 'less', 'equal', 'greater', 'question',
    'at', 'A', 'B', 'C', 'D', 'E', 'F', 'G',
    'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O',
    'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W',
    'X', 'Y', 'Z', 'bracketleft', 'backslash', 'bracketright', 'asciicircum', 'underscore',
    'grave', 'a', 'b', 'c', 'd', 'e', 'f', 'g',
    'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o',
    'p', 'q', 'r', 's', 't', 'u', 'v', 'w',
    'x', 'y', 'z', 'braceleft', 'bar', 'braceright', 'asciitilde', null,
    'Adieresis', 'Aring', 'Ccedilla', 'Eacute', 'Ntilde', 'Odieresis', 'Udieresis', 'aacute',
    'agrave', 'acircumflex', 'adieresis', 'atilde', 'aring', 'ccedilla', 'eacute', 'egrave',
    'ecircumflex', 'edieresis', 'iacute', 'igrave', 'icircumflex', 'idieresis', 'ntilde', 'oacute',
    'ograve', 'ocircumflex', 'odieresis', 'otilde', 'uacute', 'ugrave', 'ucircumflex', 'udieresis',
    'dagger', 'degree', 'cent', 'sterling', 'section', 'bullet', 'paragraph', 'germandbls',
    'registered', 'copyright', 'trademark', 'acute', 'dieresis', null, 'AE', 'Oslash',
    null, 'plusminus', null, null, 'yen', 'mu', null, null,
    null, null, null, 'ordfeminine', 'ordmasculine', null, 'ae', 'oslash',
    'questiondown', 'exclamdown', 'logicalnot', null, 'florin', null, null, 'guillemotleft',
    'guillemotright', 'ellipsis', 'space', 'Agrave', 'Atilde', 'Otilde', 'OE', 'oe',
    'endash', 'emdash', 'quotedblleft', 'quotedblright', 'quoteleft', 'quoteright', 'divide', null,
    'ydieresis', 'Ydieresis', 'fraction', 'currency', 'guilsinglleft', 'guilsinglright', 'fi', 'fl',
    'daggerdbl', 'periodcentered', 'quotesinglbase', 'quotedblbase', 'perthousand', 'Acircumflex', 'Ecircumflex', 'Aacute',
    'Edieresis', 'Egrave', 'Iacute', 'Icircumflex', 'Idieresis', 'Igrave', 'Oacute', 'Ocircumflex',
    null, 'Ograve', 'Uacute', 'Ucircumflex', 'Ugrave', 'dotlessi', 'circumflex', 'tilde',
    'macron', 'breve', 'dotaccent', 'ring', 'cedilla', 'hungarumlaut', 'ogonek', 'caron'
  ]],
  ['SymbolEncoding', [
    'space', 'exclam', 'universal', 'numbersign', 'existential', 'percent', 'ampersand', 'suchthat',
    'parenleft', 'parenright', 'asteriskmath', 'plus', 'comma', 'minus', 'period', 'slash',
    'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven',
    'eight', 'nine', 'colon', 'semicolon', 'less', 'equal', 'greater', 'question',
    'congruent', 'Alpha', 'Beta', 'Chi', 'Delta', 'Epsilon', 'Phi', 'Gamma',
    'Eta', 'Iota', 'theta1', 'Kappa', 'Lambda', 'Mu', 'Nu', 'Omicron',
    'Pi', 'Theta', 'Rho', 'Sigma', 'Tau', 'Upsilon', 'sigma1', 'Omega',
    'Xi', 'Psi', 'Zeta', 'bracketleft', 'therefore', 'bracketright', 'perpendicular', 'underscore',
    'radicalex', 'alpha', 'beta', 'chi', 'delta', 'epsilon', 'phi', 'gamma',
    'eta', 'iota', 'phi1', 'kappa', 'lambda', 'mu', 'nu', 'omicron',
    'pi', 'theta', 'rho', 'sigma', 'tau', 'upsilon', 'omega1', 'omega',
    'xi', 'psi', 'zeta', 'braceleft', 'bar', 'braceright', 'similar', null,
    null, null, null, null, null, null, null, null,
    null, null, null, null, null, null, null, null,
    null, null, null, null, null, null, null, null,
    null, null, null, null, null, null, null, null,
    'Euro', 'Upsilon1', 'minute', 'lessequal', 'fraction', 'infinity', 'florin', 'club',
    'diamond', 'heart', 'spade', 'arrowboth', 'arrowleft', 'arrowup', 'arrowright', 'arrowdown',
    'degree', 'plusminus', 'second', 'greaterequal', 'multiply', 'proportional', 'partialdiff', 'bullet',
    'divide', 'notequal', 'equivalence', 'approxequal', 'ellipsis', 'arrowvertex', 'arrowhorizex', 'carriagereturn',
    'aleph', 'Ifraktur', 'Rfraktur', 'weierstrass', 'circlemultiply', 'circleplus', 'emptyset', 'intersection',
    'union', 'propersuperset', 'reflexsuperset', 'notsubset', 'propersubset', 'reflexsubset', 'element', 'notelement',
    'angle', 'gradient', 'registerserif', 'copyrightserif', 'trademarkserif', 'product', 'radical', 'dotmath',
    'logicalnot', 'logicaland', 'logicalor', 'arrowdblboth', 'arrowdblleft', 'arrowdblup', 'arrowdblright', 'arrowdbldown',
    'lozenge', 'angleleft', 'registersans', 'copyrightsans', 'trademarksans', 'summation', 'parenlefttp', 'parenleftex',
    'parenleftbt', 'bracketlefttp', 'bracketleftex', 'bracketleftbt', 'bracelefttp', 'braceleftmid', 'braceleftbt', 'braceex',
    null, 'angleright', 'integral', 'integraltp', 'integralex', 'integralbt', 'parenrighttp', 'parenrightex',
    'parenrightbt', 'bracketrighttp', 'bracketrightex', 'bracketrightbt', 'bracerighttp', 'bracerightmid', 'bracerightbt', null
  ]],
  ['ZapfDingbatsEncoding', [
    'space', 'a1', 'a2', 'a202', 'a3', 'a4', 'a5', 'a119',
    'a118', 'a117', 'a11', 'a12', 'a13', 'a14', 'a15', 'a16',
    'a105', 'a17', 'a18', 'a19', 'a20', 'a21', 'a22', 'a23',
    'a24', 'a25', 'a26', 'a27', 'a28', 'a6', 'a7', 'a8',
    'a9', 'a10', 'a29', 'a30', 'a31', 'a32', 'a33', 'a34',
    'a35', 'a36', 'a37', 'a38', 'a39', 'a40', 'a41', 'a42',
    'a43', 'a44', 'a45', 'a46', 'a47', 'a48', 'a49', 'a50',
    'a51', 'a52', 'a53', 'a54', 'a55', 'a56', 'a57', 'a58',
    'a59', 'a60', 'a61', 'a62', 'a63', 'a64', 'a65', 'a66',
    'a67', 'a68', 'a69', 'a70', 'a71', 'a72', 'a73', 'a74',
    'a203', 'a75', 'a204', 'a76', 'a77', 'a78', 'a79', 'a81',
    'a82', 'a83', 'a84', 'a97', 'a98', 'a99', 'a100', null,
    'a89', 'a90', 'a93', 'a94', 'a91', 'a92', 'a205', 'a85',
    'a206', 'a86', 'a87', 'a88', 'a95', 'a96', null, null,
    null, null, null, null, null, null, null, null,
    null, null, null, null, null, null, null, null,
    null, 'a101', 'a102', 'a103', 'a104', 'a106', 'a107', 'a108',
    'a112', 'a111', 'a110', 'a109', 'a120', 'a121', 'a122', 'a123',
    'a124', 'a125', 'a126', 'a127', 'a128', 'a129', 'a130', 'a131',
    'a132', 'a133', 'a134', 'a135', 'a136', 'a137', 'a138', 'a139',
    'a140', 'a141', 'a142', 'a143', 'a144', 'a145', 'a146', 'a147',
    'a148', 'a149', 'a150', 'a151', 'a152', 'a153', 'a154', 'a155',
    'a156', 'a157', 'a158', 'a159', 'a160', 'a161', 'a163', 'a164',
    'a196', 'a165', 'a192', 'a166', 'a167', 'a168', 'a169', 'a170',
    'a171', 'a172', 'a173', 'a162', 'a174', 'a175', 'a176', 'a177',
    'a178', 'a179', 'a193', 'a180', 'a199', 'a181', 'a200', 'a182',
    null, 'a201', 'a183', 'a184', 'a197', 'a185', 'a194', 'a198',
    'a186', 'a195', 'a187', 'a188', 'a189', 'a190', 'a191', null
  ]]
]);
const SYMBOL_ENCODINGS = new Map([
  ['Symbol', 'SymbolEncoding'],
  ['ZapfDingbats', 'ZapfDingbatsEncoding']
]);

export function standardPdfFontMetrics(fontName, encodingName) {
  const widths = WIDTHS.get(fontName);
  if (!widths) return null;
  const glyphs = ENCODINGS.get(encodingName ?? SYMBOL_ENCODINGS.get(fontName));
  return { widths, glyphs };
}

export function standardPdfEncoding(encodingName) {
  return ENCODINGS.get(encodingName);
}

/*!
 * Unicode eşlemeleri Adobe Glyph List ve ITC Zapf Dingbats Glyph List tablolarından türetilmiştir.
 * https://github.com/adobe-type-tools/agl-aglfn
 * Copyright 2002-2019 Adobe (http://www.adobe.com/).
 *
 * Redistribution and use in source and binary forms, with or without modification, are permitted provided that
 * the following conditions are met:
 * Redistributions of source code must retain the above copyright notice, this list of conditions and the following
 * disclaimer.
 * Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the
 * following disclaimer in the documentation and/or other materials provided with the distribution.
 * Neither the name of Adobe nor the names of its contributors may be used to endorse or promote products derived
 * from this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED
 * WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A
 * PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR
 * ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
 * LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR
 * TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF
 * ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
// Noktalar, Unicode karşılığı olmayan veya özel kullanım alanında kalan glifleri gösterir.
const SYMBOL_TEXT = new Map([
  ['SymbolEncoding',
    ' !∀#∃%&∋()∗+,−./' +
    '0123456789:;<=>?' +
    '≅ΑΒΧ∆ΕΦΓΗΙϑΚΛΜΝΟ' +
    'ΠΘΡΣΤΥςΩΞΨΖ[∴]⊥_' +
    '·αβχδεφγηιϕκλµνο' +
    'πθρστυϖωξψζ{|}∼·' +
    '················' +
    '················' +
    '€ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓' +
    '°±″≥×∝∂•÷≠≡≈…··↵' +
    'ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉' +
    '∠∇···∏√⋅¬∧∨⇔⇐⇑⇒⇓' +
    '◊〈···∑··········' +
    '·〉∫⌠·⌡··········'],
  ['ZapfDingbatsEncoding',
    ' ✁✂✃✄☎✆✇✈✉☛☞✌✍✎✏' +
    '✐✑✒✓✔✕✖✗✘✙✚✛✜✝✞✟' +
    '✠✡✢✣✤✥✦✧★✩✪✫✬✭✮✯' +
    '✰✱✲✳✴✵✶✷✸✹✺✻✼✽✾✿' +
    '❀❁❂❃❄❅❆❇❈❉❊❋●❍■❏' +
    '❐❑❒▲▼◆❖◗❘❙❚❛❜❝❞·' +
    '❨❩❪❫❬❭❮❯❰❱❲❳❴❵··' +
    '················' +
    '·❡❢❣❤❥❦❧♣♦♥♠①②③④' +
    '⑤⑥⑦⑧⑨⑩❶❷❸❹❺❻❼❽❾❿' +
    '➀➁➂➃➄➅➆➇➈➉➊➋➌➍➎➏' +
    '➐➑➒➓➔→↔↕➘➙➚➛➜➝➞➟' +
    '➠➡➢➣➤➥➦➧➨➩➪➫➬➭➮➯' +
    '·➱➲➳➴➵➶➷➸➹➺➻➼➽➾·']
]);
const SYMBOL_GLYPHS = new Map([...SYMBOL_TEXT].map(([encoding, text]) => [
  encoding,
  new Map(ENCODINGS.get(encoding).flatMap((glyph, index) => glyph && text[index] !== '·' ? [[glyph, text[index]]] : []))
]));

export function standardPdfSymbolGlyph(glyph, dingbats) {
  return (dingbats ? SYMBOL_GLYPHS.get('ZapfDingbatsEncoding').get(glyph) : null) ?? SYMBOL_GLYPHS.get('SymbolEncoding').get(glyph);
}
