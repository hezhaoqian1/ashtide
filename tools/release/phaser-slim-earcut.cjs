/**
 * Slim 2D Simple-Polygon Ear-Clipper for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Replaces stock Phaser 3.90 `geom/polygon/Earcut.js` (Mapbox Earcut 2.2.4, ~24.8 kB source /
 * ~6.4 kB min). In Ashtide's slim build, the ONLY live caller is `MultiPipeline.batchFillPath`
 * calling `Earcut(polygonCache)` with flat 2D `[x0, y0, ...]` coordinates (zero holes, dim === 2),
 * including concave polygons such as the 8-vertex 4-point starburst in `AshtideScene` and card
 * face silhouettes in `cardFaceVisuals`.
 *
 * Retains full 2D simple-polygon ear-clipping (CW/CCW winding normalization, duplicate/collinear
 * point filtering, reflex-vertex triangle containment checks, local-intersection cure, and
 * fallback diagonal polygon splitting) while dropping hole-bridging, z-order Morton hashing,
 * `dim !== 2` stride paths, `earcut.deviation`, and `earcut.flatten`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Mapbox Earcut untouched.
 */

'use strict';

function unsupportedSlimEarcut (featureName)
{
    throw new Error(
        '[Ashtide Phaser Slim] Geom.Polygon.Earcut.' +
            featureName +
            ' is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable polygon holes, dim!=2, or Earcut helpers.'
    );
}

function Node (i, x, y)
{
    this.i = i;
    this.x = x;
    this.y = y;
    this.prev = null;
    this.next = null;
}

function insertNode (i, x, y, last)
{
    var p = new Node(i, x, y);

    if (!last)
    {
        p.prev = p;
        p.next = p;
    }
    else
    {
        p.next = last.next;
        p.prev = last;
        last.next.prev = p;
        last.next = p;
    }

    return p;
}

function removeNode (p)
{
    p.next.prev = p.prev;
    p.prev.next = p.next;
}

function equals (p1, p2)
{
    return p1.x === p2.x && p1.y === p2.y;
}

function area (p, q, r)
{
    return (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y);
}

function pointInTriangle (ax, ay, bx, by, cx, cy, px, py)
{
    return (cx - px) * (ay - py) >= (ax - px) * (cy - py) &&
           (ax - px) * (by - py) >= (bx - px) * (ay - py) &&
           (bx - px) * (cy - py) >= (cx - px) * (by - py);
}

function sign (num)
{
    return num > 0 ? 1 : num < 0 ? -1 : 0;
}

function onSegment (p, q, r)
{
    return q.x <= Math.max(p.x, r.x) && q.x >= Math.min(p.x, r.x) &&
           q.y <= Math.max(p.y, r.y) && q.y >= Math.min(p.y, r.y);
}

function intersects (p1, q1, p2, q2)
{
    var o1 = sign(area(p1, q1, p2));
    var o2 = sign(area(p1, q1, q2));
    var o3 = sign(area(p2, q2, p1));
    var o4 = sign(area(p2, q2, q1));

    if (o1 !== o2 && o3 !== o4)
    {
        return true;
    }

    if (o1 === 0 && onSegment(p1, p2, q1)) { return true; }
    if (o2 === 0 && onSegment(p1, q2, q1)) { return true; }
    if (o3 === 0 && onSegment(p2, p1, q2)) { return true; }
    if (o4 === 0 && onSegment(p2, q1, q2)) { return true; }

    return false;
}

function intersectsPolygon (a, b)
{
    var p = a;

    do
    {
        if (p.i !== a.i && p.next.i !== a.i && p.i !== b.i && p.next.i !== b.i &&
            intersects(p, p.next, a, b))
        {
            return true;
        }
        p = p.next;
    }
    while (p !== a);

    return false;
}

function locallyInside (a, b)
{
    return area(a.prev, a, a.next) < 0
        ? area(a, b, a.next) >= 0 && area(a, a.prev, b) >= 0
        : area(a, b, a.prev) < 0 || area(a, a.next, b) < 0;
}

function middleInside (a, b)
{
    var p = a;
    var inside = false;
    var px = (a.x + b.x) * 0.5;
    var py = (a.y + b.y) * 0.5;

    do
    {
        if (((p.y > py) !== (p.next.y > py)) && p.next.y !== p.y &&
            (px < (p.next.x - p.x) * (py - p.y) / (p.next.y - p.y) + p.x))
        {
            inside = !inside;
        }
        p = p.next;
    }
    while (p !== a);

    return inside;
}

function isValidDiagonal (a, b)
{
    return a.next.i !== b.i && a.prev.i !== b.i && !intersectsPolygon(a, b) &&
        (locallyInside(a, b) && locallyInside(b, a) && middleInside(a, b) &&
            (area(a.prev, a, b.prev) || area(a, b.prev, b)) ||
            equals(a, b) && area(a.prev, a, a.next) > 0 && area(b.prev, b, b.next) > 0);
}

function splitPolygon (a, b)
{
    var a2 = new Node(a.i, a.x, a.y);
    var b2 = new Node(b.i, b.x, b.y);
    var an = a.next;
    var bp = b.prev;

    a.next = b;
    b.prev = a;

    a2.next = an;
    an.prev = a2;

    b2.next = a2;
    a2.prev = b2;

    bp.next = b2;
    b2.prev = bp;

    return b2;
}

function filterPoints (start, end)
{
    if (!start)
    {
        return start;
    }

    if (!end)
    {
        end = start;
    }

    var p = start;
    var again;

    do
    {
        again = false;

        if (equals(p, p.next) || area(p.prev, p, p.next) === 0)
        {
            removeNode(p);
            p = end = p.prev;

            if (p === p.next)
            {
                break;
            }

            again = true;
        }
        else
        {
            p = p.next;
        }
    }
    while (again || p !== end);

    return end;
}

function isEar (ear)
{
    var a = ear.prev;
    var b = ear;
    var c = ear.next;

    if (area(a, b, c) >= 0)
    {
        return false;
    }

    var ax = a.x, bx = b.x, cx = c.x;
    var ay = a.y, by = b.y, cy = c.y;

    var x0 = ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx);
    var y0 = ay < by ? (ay < cy ? ay : cy) : (by < cy ? by : cy);
    var x1 = ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx);
    var y1 = ay > by ? (ay > cy ? ay : cy) : (by > cy ? by : cy);

    var p = c.next;

    while (p !== a)
    {
        if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 &&
            pointInTriangle(ax, ay, bx, by, cx, cy, p.x, p.y) &&
            area(p.prev, p, p.next) >= 0)
        {
            return false;
        }

        p = p.next;
    }

    return true;
}

function cureLocalIntersections (start, triangles)
{
    var p = start;

    do
    {
        var a = p.prev;
        var b = p.next.next;

        if (!equals(a, b) && intersects(a, p, p.next, b) && locallyInside(a, b) && locallyInside(b, a))
        {
            triangles.push(a.i, p.i, b.i);

            removeNode(p);
            removeNode(p.next);

            p = start = b;
        }

        p = p.next;
    }
    while (p !== start);

    return filterPoints(p);
}

function splitEarcut (start, triangles)
{
    var a = start;

    do
    {
        var b = a.next.next;

        while (b !== a.prev)
        {
            if (a.i !== b.i && isValidDiagonal(a, b))
            {
                var c = splitPolygon(a, b);

                a = filterPoints(a, a.next);
                c = filterPoints(c, c.next);

                earcutLinked(a, triangles, 0);
                earcutLinked(c, triangles, 0);

                return;
            }

            b = b.next;
        }

        a = a.next;
    }
    while (a !== start);
}

function earcutLinked (ear, triangles, pass)
{
    if (!ear)
    {
        return;
    }

    var stop = ear;
    var prev;
    var next;

    while (ear.prev !== ear.next)
    {
        prev = ear.prev;
        next = ear.next;

        if (isEar(ear))
        {
            triangles.push(prev.i, ear.i, next.i);

            removeNode(ear);

            ear = next.next;
            stop = next.next;

            continue;
        }

        ear = next;

        if (ear === stop)
        {
            if (!pass)
            {
                earcutLinked(filterPoints(ear), triangles, 1);
            }
            else if (pass === 1)
            {
                ear = cureLocalIntersections(filterPoints(ear), triangles);
                earcutLinked(ear, triangles, 2);
            }
            else if (pass === 2)
            {
                splitEarcut(ear, triangles);
            }

            break;
        }
    }
}

function earcut (data, holeIndices, dim)
{
    if (holeIndices && holeIndices.length > 0)
    {
        unsupportedSlimEarcut('holeIndices');
    }

    if (dim && dim !== 2)
    {
        unsupportedSlimEarcut('dim!=2');
    }

    var triangles = [];

    if (!data || data.length < 6)
    {
        return triangles;
    }

    var len = data.length - (data.length % 2);
    var sum = 0;
    var i;
    var j;

    for (i = 0, j = len - 2; i < len; i += 2)
    {
        var xi = data[i];
        var yi = data[i + 1];

        if (!isFinite(xi) || !isFinite(yi))
        {
            return triangles;
        }

        sum += (data[j] - xi) * (yi + data[j + 1]);
        j = i;
    }

    var last = null;

    if (sum > 0)
    {
        for (i = 0; i < len; i += 2)
        {
            last = insertNode(i >> 1, data[i], data[i + 1], last);
        }
    }
    else
    {
        for (i = len - 2; i >= 0; i -= 2)
        {
            last = insertNode(i >> 1, data[i], data[i + 1], last);
        }
    }

    if (last && equals(last, last.next))
    {
        removeNode(last);
        last = last.next;
    }

    if (!last || last.next === last.prev)
    {
        return triangles;
    }

    earcutLinked(last, triangles, 0);

    return triangles;
}

earcut.deviation = function ()
{
    unsupportedSlimEarcut('deviation');
};

earcut.flatten = function ()
{
    unsupportedSlimEarcut('flatten');
};

module.exports = earcut;
