/**
 * Slim Display.Color.ValueToColor implementation for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Replaces stock `ValueToColor.js` + `HexStringToColor.js` + `RGBStringToColor.js` +
 * `IntegerToColor.js` + `IntegerToRGB.js` + `ObjectToColor.js` while preserving exact
 * parsing semantics for hex strings (`#rgb`, `#rrggbb`, `0xrrggbb`), CSS `rgb(...)` /
 * `rgba(...)`, 24-bit/32-bit integers, and `{ r, g, b, a }` color objects.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Color = require('./phaser-slim-color.cjs');

var RGB_RE = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*(\d+(?:\.\d+)?))?\s*\)$/;
var HEX_SHORT_RE = /^(?:#|0x)?([a-f\d])([a-f\d])([a-f\d])$/i;
var HEX_FULL_RE = /^(?:#|0x)?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i;

function ValueToColor (input)
{
    var t = typeof input;

    if (t === 'string')
    {
        var color = new Color();

        if (input.slice(0, 3).toLowerCase() === 'rgb')
        {
            var rgbMatch = RGB_RE.exec(input.toLowerCase());

            if (rgbMatch)
            {
                var a = (rgbMatch[4] !== undefined) ? parseFloat(rgbMatch[4]) : 1;

                color.setTo(
                    parseInt(rgbMatch[1], 10),
                    parseInt(rgbMatch[2], 10),
                    parseInt(rgbMatch[3], 10),
                    a * 255
                );
            }

            return color;
        }

        var expanded = input.replace(HEX_SHORT_RE, function (_m, r, g, b)
        {
            return r + r + g + g + b + b;
        });
        var hexMatch = HEX_FULL_RE.exec(expanded);

        if (hexMatch)
        {
            color.setTo(
                parseInt(hexMatch[1], 16),
                parseInt(hexMatch[2], 16),
                parseInt(hexMatch[3], 16)
            );
        }

        return color;
    }

    if (t === 'number')
    {
        var alpha = (input > 16777215) ? (input >>> 24) : 255;

        return new Color((input >> 16) & 0xff, (input >> 8) & 0xff, input & 0xff, alpha);
    }

    if (t === 'object')
    {
        if (input === null)
        {
            return new Color();
        }

        return new Color(input.r, input.g, input.b, input.a);
    }
}

module.exports = ValueToColor;
