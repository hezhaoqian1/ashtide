/**
 * Slim Input.Keyboard.KeyCodes constant table for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compactly constructs the exact 98-key mutable `Phaser.Input.Keyboard.KeyCodes` object
 * (A..Z, F1..F12, ZERO..NINE, NUMPAD_ZERO..NUMPAD_NINE, NUMPAD_ADD/SUBTRACT, and all
 * named/Firefox special keys) with 100% key-for-key and value-for-value parity with stock
 * `input/keyboard/keys/KeyCodes.js`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var KeyCodes = require('./phaser-slim-unsupported.cjs').seq(
    '8 BACKSPACE TAB 13 ENTER 16 SHIFT CTRL ALT PAUSE CAPS_LOCK 27 ESC ' +
    '32 SPACE PAGE_UP PAGE_DOWN END HOME LEFT UP RIGHT DOWN 42 PRINT_SCREEN ' +
    '45 INSERT DELETE 58 COLON SEMICOLON_FIREFOX COMMA_FIREFOX_WINDOWS ' +
    '62 COMMA_FIREFOX 174 BRACKET_RIGHT_FIREFOX BRACKET_LEFT_FIREFOX ' +
    '186 SEMICOLON PLUS COMMA MINUS PERIOD FORWARD_SLASH BACKTICK ' +
    '219 OPEN_BRACKET BACK_SLASH CLOSED_BRACKET QUOTES'
);

'ZERO ONE TWO THREE FOUR FIVE SIX SEVEN EIGHT NINE  ADD  SUBTRACT'.split(' ').forEach((name, i) =>
{
    if (name)
    {
        if (i < 10) KeyCodes[name] = 48 + i;
        KeyCodes['NUMPAD_' + name] = 96 + i;
    }
});

for (var i = 26; i--; )
{
    KeyCodes[String.fromCharCode(65 + i)] = 65 + i;

    if (i < 12) KeyCodes['F' + (i + 1)] = 112 + i;
}

module.exports = KeyCodes;
