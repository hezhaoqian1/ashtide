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

function normalizeNames (names)
{
    if (typeof names === 'string')
    {
        return names.split(/\s+/);
    }

    return Array.isArray(names) ? names : [];
}

function attachPruned (target, prefix, names)
{
    var list = normalizeNames(names);

    for (var i = 0; i < list.length; i++)
    {
        var raw = list[i];
        var name = typeof raw === 'string' ? raw.trim() : '';

        if (name)
        {
            target[name] = makePruned(prefix ? prefix + '.' + name : name);
        }
    }

    return target;
}

function attachPrunedAccessors (target, prefix, names, enumerable)
{
    var list = normalizeNames(names);
    var isEnumerable = (enumerable !== false);

    for (var i = 0; i < list.length; i++)
    {
        var raw = list[i];
        var name = typeof raw === 'string' ? raw.trim() : '';

        if (name)
        {
            var fn = makePruned(prefix ? prefix + '.' + name : name);

            Object.defineProperty(target, name, {
                configurable: true,
                enumerable: isEnumerable,
                get: fn,
                set: fn
            });
        }
    }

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

    function run (fn, ctx, a, b, c)
    {
        if (typeof fn !== 'function')
        {
            return;
        }

        try
        {
            var n = arguments.length;

            if (n <= 2) { fn.call(ctx); }
            else if (n === 3) { fn.call(ctx, a); }
            else if (n === 4) { fn.call(ctx, a, b); }
            else { fn.call(ctx, a, b, c); }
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
        capture: capture,
        run: run,
        off: off,
        rethrow: function ()
        {
            if (hasErr)
            {
                throw firstErr;
            }
        }
    };
}

module.exports = {
    unsupported: unsupported,
    makePruned: makePruned,
    attachPruned: attachPruned,
    attachPrunedAccessors: attachPrunedAccessors,
    createGuard: createGuard
};
