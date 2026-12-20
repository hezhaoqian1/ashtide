/**
 * Slim Utils.Class for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Preserves 100% stock Phaser 3.90 / klasse semantics: `initialize` function validation,
 * `Extends` prototype inheritance & default super-forwarding ctor, single or array `Mixins`
 * (constructor prototype or plain object), getter/setter descriptors (default `enumerable: true`,
 * `configurable: true`), non-configurable final-property guard (`Class.ignoreFinals`),
 * `Class.extend`, `Class.mixin`, and `delete definition.initialize/Extends/Mixins` parity.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var gopd = Object.getOwnPropertyDescriptor;

function extend (ctor, definition, isClassDescriptor, parent)
{
    var proto = ctor.prototype;

    for (var k in definition)
    {
        if (!Object.hasOwn(definition, k))
        {
            continue;
        }

        var def = isClassDescriptor ? definition[k] : gopd(definition, k);

        if (!isClassDescriptor && def.value && typeof def.value === 'object')
        {
            def = def.value;
        }

        if (def && (typeof def.get === 'function' || typeof def.set === 'function'))
        {
            if (def.enumerable === undefined)
            {
                Reflect.set(def, 'enumerable', true);
            }

            if (def.configurable === undefined)
            {
                Reflect.set(def, 'configurable', true);
            }

            var prop = gopd(parent ? parent.prototype : proto, k);

            if (prop && prop.value && typeof prop.value === 'object')
            {
                prop = prop.value;
            }

            if (prop && prop.configurable === false)
            {
                if (Class.ignoreFinals)
                {
                    continue;
                }

                throw new Error("cannot override final property '" + k + "', set Class.ignoreFinals = true to skip");
            }

            Object.defineProperty(proto, k, def);
        }
        else
        {
            Reflect.set(proto, k, definition[k]);
        }
    }
}

function mixin (myClass, mixins)
{
    if (mixins)
    {
        for (var m of Array.isArray(mixins) ? mixins : [ mixins ])
        {
            extend(myClass, m.prototype || m);
        }
    }
}

function Class (definition)
{
    if (!definition)
    {
        definition = {};
    }

    var initialize = definition.initialize;

    if (initialize)
    {
        if (typeof initialize !== 'function')
        {
            throw new Error('initialize must be a function');
        }

        Reflect.deleteProperty(definition, 'initialize');
    }

    var base = definition.Extends;

    if (base)
    {
        if (!initialize)
        {
            initialize = function ()
            {
                base.apply(this, arguments);
            };
        }

        Reflect.set(initialize, 'prototype', Object.create(base.prototype));

        Reflect.deleteProperty(definition, 'Extends');
    }
    else if (!initialize)
    {
        initialize = function () {};
    }

    Reflect.set(initialize.prototype, 'constructor', initialize);

    var mixins = definition.Mixins;

    if (mixins)
    {
        Reflect.deleteProperty(definition, 'Mixins');
        mixin(initialize, mixins);
    }

    extend(initialize, definition, true, base);

    return initialize;
}

Class.extend = extend;
Class.mixin = mixin;
Class.ignoreFinals = false;

module.exports = Class;
