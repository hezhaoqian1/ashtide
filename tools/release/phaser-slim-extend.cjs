/**
 * Slim Utils.Objects.Extend for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 / jQuery.extend semantics (shallow & deep boolean flag,
 * 1-arg `target = this`, circular `target === copy` guard, `IsPlainObject` + `Array.isArray`
 * deep cloning, skipping `undefined` values) while inlining its single-caller `IsPlainObject`
 * check to eliminate an extra CommonJS module wrapper.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var isArray = Array.isArray;

function isPlain (obj)
{
    if (!obj || typeof obj !== 'object' || obj.nodeType || obj === obj.window)
    {
        return false;
    }

    try
    {
        return !obj.constructor || Object.hasOwn(obj.constructor.prototype, 'isPrototypeOf');
    }
    catch (e)
    {
        return false;
    }
}

function Extend (...args)
{
    var target = args[0] || {};
    var i = 1;
    var length = args.length;
    var deep = false;
    var options;
    var name;
    var src;
    var copy;
    var clone;

    if (typeof target === 'boolean')
    {
        deep = target;
        target = args[1] || {};
        i = 2;
    }

    if (length === i)
    {
        target = this == null ? globalThis : Object(this);
        --i;
    }

    var isObj = target !== null && (typeof target === 'object' || typeof target === 'function');

    for (; i < length; i++)
    {
        if ((options = args[i]) != null)
        {
            for (name in options)
            {
                src = target[name];
                copy = options[name];

                if (target === copy)
                {
                    continue;
                }

                if (deep && copy && (isArray(copy) ? (clone = isArray(src) ? src : []) : isPlain(copy) && (clone = isPlain(src) ? src : {})))
                {
                    var merged = Extend(deep, clone, copy);

                    if (isObj)
                    {
                        Reflect.set(target, name, merged);
                    }
                }
                else if (copy !== undefined && isObj)
                {
                    Reflect.set(target, name, copy);
                }
            }
        }
    }

    return target;
}

module.exports = Extend;
