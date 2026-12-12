/**
 * Slim Math barrel + Alea RandomDataGenerator for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Within Ashtide's slim module graph, `phaser/src/math/index.js` is required exclusively
 * by `core/Config.js` (to initialize `PhaserMath.RND = new PhaserMath.RandomDataGenerator(seed)`)
 * and `utils/object/GetAdvancedValue.js` (to call `MATH.RND.pick`, `integerInRange`, and
 * `realInRange`). Stock `math/index.js` statically pulls in 74 unused math modules, and stock
 * `RandomDataGenerator.js` adds unused UUID/angle/rotation/timestamp/shuffle/weightedPick helpers.
 *
 * This module implements a compact, bit-exact Alea `RandomDataGenerator` preserving full seed
 * parity (`init`, `sow`, `state`, `hash`, `rnd`, `frac`, `integer`, `real`, `integerInRange`,
 * `between`, `realInRange`, `pick`) plus the mutable `{ RandomDataGenerator, RND }` singleton
 * contract, while failing loudly on pruned convenience methods.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

function unsupportedSlimRnd (methodName)
{
    throw new Error(
        'Math.RandomDataGenerator.' + methodName +
        ' is unavailable in ASHTIDE_PHASER_MODE=slim; rebuild with ASHTIDE_PHASER_MODE=full to enable full Phaser RandomDataGenerator.'
    );
}

function RandomDataGenerator (seeds)
{
    if (seeds === undefined) { seeds = [ (Date.now() * Math.random()).toString() ]; }

    this.c = 1;
    this.s0 = 0;
    this.s1 = 0;
    this.s2 = 0;
    this.n = 0;
    this.signs = [ -1, 1 ];

    if (seeds)
    {
        this.init(seeds);
    }
}

RandomDataGenerator.prototype = {

    constructor: RandomDataGenerator,

    rnd: function ()
    {
        var t = 2091639 * this.s0 + this.c * 2.3283064365386963e-10;

        this.c = t | 0;
        this.s0 = this.s1;
        this.s1 = this.s2;
        this.s2 = t - this.c;

        return this.s2;
    },

    hash: function (data)
    {
        var h;
        var n = this.n;

        data = data.toString();

        for (var i = 0; i < data.length; i++)
        {
            n += data.charCodeAt(i);
            h = 0.02519603282416938 * n;
            n = h >>> 0;
            h -= n;
            h *= n;
            n = h >>> 0;
            h -= n;
            n += h * 0x100000000;
        }

        this.n = n;

        return (n >>> 0) * 2.3283064365386963e-10;
    },

    init: function (seeds)
    {
        if (typeof seeds === 'string')
        {
            this.state(seeds);
        }
        else
        {
            this.sow(seeds);
        }
    },

    sow: function (seeds)
    {
        this.n = 0xefc8249d;
        this.s0 = this.hash(' ');
        this.s1 = this.hash(' ');
        this.s2 = this.hash(' ');
        this.c = 1;

        if (!seeds)
        {
            return;
        }

        for (var i = 0; i < seeds.length && (seeds[i] != null); i++)
        {
            var seed = seeds[i];

            this.s0 -= this.hash(seed);
            this.s0 += ~~(this.s0 < 0);
            this.s1 -= this.hash(seed);
            this.s1 += ~~(this.s1 < 0);
            this.s2 -= this.hash(seed);
            this.s2 += ~~(this.s2 < 0);
        }
    },

    integer: function ()
    {
        return this.rnd() * 0x100000000;
    },

    frac: function ()
    {
        return this.rnd() + (this.rnd() * 0x200000 | 0) * 1.1102230246251565e-16;
    },

    real: function ()
    {
        return this.integer() + this.frac();
    },

    integerInRange: function (min, max)
    {
        return Math.floor(this.realInRange(0, max - min + 1) + min);
    },

    between: function (min, max)
    {
        return Math.floor(this.realInRange(0, max - min + 1) + min);
    },

    realInRange: function (min, max)
    {
        return this.frac() * (max - min) + min;
    },

    pick: function (array)
    {
        return array[this.integerInRange(0, array.length - 1)];
    },

    state: function (state)
    {
        if (typeof state === 'string' && (/^!rnd/).test(state))
        {
            var parts = state.split(',');

            this.c = parseFloat(parts[1]);
            this.s0 = parseFloat(parts[2]);
            this.s1 = parseFloat(parts[3]);
            this.s2 = parseFloat(parts[4]);
        }

        return [ '!rnd', this.c, this.s0, this.s1, this.s2 ].join(',');
    },

    normal: function () { unsupportedSlimRnd('normal'); },
    uuid: function () { unsupportedSlimRnd('uuid'); },
    sign: function () { unsupportedSlimRnd('sign'); },
    weightedPick: function () { unsupportedSlimRnd('weightedPick'); },
    timestamp: function () { unsupportedSlimRnd('timestamp'); },
    angle: function () { unsupportedSlimRnd('angle'); },
    rotation: function () { unsupportedSlimRnd('rotation'); },
    shuffle: function () { unsupportedSlimRnd('shuffle'); }

};

module.exports = {
    RandomDataGenerator: RandomDataGenerator,
    RND: null
};
