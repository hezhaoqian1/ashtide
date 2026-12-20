/**
 * Slim DOM.GetInnerHeight for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 behavior (`!iOS -> window.innerHeight`, iOS `100vh` ruler
 * measurement, and exact `Math.abs(window.orientation) === 90` handling) while wrapping DOM
 * append/measure/remove in `try/finally` so a throwing `offsetHeight` never leaks a `div`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

function GetInnerHeight (iOS)
{
    var win = window;

    if (!iOS)
    {
        return win.innerHeight;
    }

    var isLandscape = () => Math.abs(win.orientation) === 90;
    var axis = isLandscape();
    var doc = document;
    var ruler = doc.createElement('div');
    var height;
    var width;

    ruler.setAttribute('style', 'position: fixed; height: 100vh; width: 0; top: 0');

    try
    {
        doc.documentElement.appendChild(ruler);
        height = ruler.offsetHeight;
        width = win.innerWidth;
    }
    finally
    {
        ruler.parentNode?.removeChild(ruler);
    }

    return isLandscape() === axis ? height : width;
}

module.exports = GetInnerHeight;
