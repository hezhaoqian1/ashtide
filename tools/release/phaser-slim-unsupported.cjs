/**
 * Shared fail-loud helper for Ashtide Phaser Slim stubs (ASHTIDE_PHASER_MODE=slim).
 *
 * Consolidates repeated error templates and pruned method/accessor wrappers across all
 * `phaser-slim-*.cjs` modules while preserving exact qualified feature names and
 * actionable `ASHTIDE_PHASER_MODE=slim` / `ASHTIDE_PHASER_MODE=full` diagnostics.
 */

'use strict';

function unsupported (qualifiedName)
{
    throw new Error(
        '[Ashtide Phaser Slim] ' +
            qualifiedName +
            ' is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable full Phaser support.'
    );
}

function makePruned (qualifiedName)
{
    return function ()
    {
        unsupported(qualifiedName);
    };
}

function forEachPruned (prefix, names, cb)
{
    var list = typeof names === 'string' ? names.split(/\s+/) : (Array.isArray(names) ? names : []);

    for (var i = 0; i < list.length; i++)
    {
        var raw = list[i];
        var name = typeof raw === 'string' ? raw.trim() : '';

        if (name)
        {
            cb(name, makePruned(prefix ? prefix + '.' + name : name));
        }
    }
}

function attachPruned (target, prefix, names)
{
    forEachPruned(prefix, names, function (name, fn)
    {
        target[name] = fn;
    });

    return target;
}

function attachPrunedAccessors (target, prefix, names, enumerable)
{
    var isEnumerable = (enumerable !== false);

    forEachPruned(prefix, names, function (name, fn)
    {
        Object.defineProperty(target, name, {
            configurable: true,
            enumerable: isEnumerable,
            get: fn,
            set: fn
        });
    });

    return target;
}

function createGuard ()
{
    var hasErr = false;
    var firstErr;

    function capture (err)
    {
        if (!hasErr)
        {
            hasErr = true;
            firstErr = err;
        }
    }

    function run (fn, ctx, ...args)
    {
        if (typeof fn !== 'function')
        {
            return;
        }

        try
        {
            fn.apply(ctx, args);
        }
        catch (err)
        {
            capture(err);
        }
    }

    function off (emitter, ev, fn, ctx)
    {
        if (!emitter || typeof emitter.off !== 'function')
        {
            return;
        }

        if (Array.isArray(ev))
        {
            for (var i = 0; i < ev.length; i += 2)
            {
                run(emitter.off, emitter, ev[i], ev[i + 1], fn);
            }

            return;
        }

        run(emitter.off, emitter, ev, fn, ctx);
    }

    return {
        capture,
        run,
        off,
        rethrow ()
        {
            if (hasErr)
            {
                throw firstErr;
            }
        }
    };
}

function seq (spec, target)
{
    var out = target || {};
    var next = 0;

    if (typeof spec === 'string')
    {
        for (var tok of spec.split(' '))
        {
            if (tok)
            {
                if (+tok == tok) next = +tok;
                else out[tok] = next++;
            }
        }
    }

    return out;
}

module.exports = {
    unsupported,
    makePruned,
    attachPruned,
    attachPrunedAccessors,
    createGuard,
    seq
};
