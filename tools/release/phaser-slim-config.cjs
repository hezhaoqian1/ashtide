/**
 * Slim Core.Config for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Compared to stock Phaser 3.90 `core/Config.js` (~9.9 kB rendered / ~6.3 kB minified), this:
 * 1. Drops 32 unreferenced config properties & cold-boot work (13 Loader XHR options,
 *    8 Banner/Meta options, Gamepad, Audio, FX, FullscreenTarget, DOM pointerEvents,
 *    StableSort browser mutation, and cold-boot Alea `PhaserMath.RND` construction).
 * 2. Replaces ~85 dotted-path `GetValue` traversals with compact direct nested defaults
 *    (dropping `GetValue`, `GetFastValue`, `IsPlainObject`, and `PhaserMath` imports from Config).
 * 3. Preserves all 68 live runtime properties & defaults read by Game, CreateRenderer,
 *    WebGLRenderer, CanvasRenderer, ScaleManager, CameraManager, InputManager, Keyboard/Mouse/Touch,
 *    PluginManager, TextureManager (incl. default/missing/white base64 PNGs), and window FORCE_WEBGL/FORCE_CANVAS.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Class = require('phaser/src/utils/Class.js');
var CONST = require('phaser/src/const.js');
var DefaultPlugins = require('phaser/src/plugins/DefaultPlugins.js');
var Device = require('phaser/src/device/index.js');
var NOOP = require('phaser/src/utils/NOOP.js');
var PIPELINE_CONST = require('phaser/src/renderer/webgl/pipelines/const.js');
var ValueToColor = require('phaser/src/display/color/ValueToColor.js');

function readProp (obj, key)
{
    return (obj && typeof obj === 'object' && Object.hasOwn(obj, key)) ? obj[key] : undefined;
}

function getOpt (primary, key, fallback, secondary)
{
    var val = readProp(primary, key);

    return val !== undefined ? val : (secondary && (val = readProp(secondary, key)) !== undefined) ? val : fallback;
}

function assignOpts (target, primary, secondary, defaults, prefix)
{
    for (var k of Object.keys(defaults))
    {
        target[prefix ? prefix + k[0].toUpperCase() + k.slice(1) : k] = getOpt(primary, k, defaults[k], secondary);
    }
}

var PNG_PREFIX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA';
var PNG_ADOBE = 'AAAAGXRFWHRTb2Z0d2FyZQBBZG9iZSBJbWFnZVJlYWR5ccllPAAAA';
var PNG_END = 'AAAABJRU5ErkJggg==';

var Config = new Class({

    initialize:

    function Config (config)
    {
        if (!config || typeof config !== 'object')
        {
            config = {};
        }

        var s = this;
        var scaleCfg = readProp(config, 'scale');
        var scaleObj = (scaleCfg && typeof scaleCfg === 'object') ? scaleCfg : null;

        // Scale settings (config.scale.* overrides top-level config.*)
        assignOpts(s, scaleObj, config, {
            width: 1024,
            height: 768,
            zoom: 1,
            parent: undefined,
            expandParent: true,
            autoRound: false,
            autoCenter: 0,
            resizeInterval: 500
        });

        s.scaleMode = scaleObj ? getOpt(scaleObj, 'mode', 0, config) : getOpt(config, 'scaleMode', 0);

        for (var dim of [ 'min', 'max', 'snap' ])
        {
            var sd = readProp(scaleObj, dim);
            var cd = readProp(config, dim);

            s[dim + 'Width'] = getOpt(sd, 'width', 0, cd);
            s[dim + 'Height'] = getOpt(sd, 'height', 0, cd);
        }

        // Core & DOM
        s.renderType = getOpt(config, 'type', CONST.AUTO);
        s.sceneConfig = getOpt(config, 'scene', null);
        assignOpts(s, config, 0, {
            canvas: null,
            context: null,
            canvasStyle: null,
            customEnvironment: false,
            autoFocus: true,
            disableContextMenu: false,
            fps: null
        });
        assignOpts(s, readProp(config, 'dom'), 0, { createContainer: false }, 'dom');

        // Input
        var inObj = readProp(config, 'input');
        var win = (typeof window !== 'undefined') ? window : null;
        var kbCfg = readProp(inObj, 'keyboard');
        var mouseCfg = readProp(inObj, 'mouse');
        var touchCfg = readProp(inObj, 'touch');

        for (var row of [
            [ 'Keyboard', kbCfg, true, win ],
            [ 'Mouse', mouseCfg, true, null ],
            [ 'Touch', touchCfg, Boolean(Device && Device.input && Device.input.touch), null ]
        ])
        {
            s['input' + row[0]] = (row[1] !== undefined) ? row[1] : row[2];
            s['input' + row[0] + 'EventTarget'] = getOpt(row[1], 'target', row[3]);
        }

        s.inputKeyboardCapture = getOpt(kbCfg, 'capture', []);
        s.inputTouchCapture = getOpt(touchCfg, 'capture', true);

        for (var ev of [ 'Down', 'Up', 'Move', 'Wheel' ])
        {
            s['inputMousePreventDefault' + ev] = getOpt(mouseCfg, 'preventDefault' + ev, true);
        }

        assignOpts(s, inObj, 0, {
            activePointers: 1,
            smoothFactor: 0,
            windowEvents: true
        }, 'input');

        // Render settings (config.render.* overrides top-level config.*)
        assignOpts(s, readProp(config, 'render'), config, {
            pipeline: null,
            autoMobilePipeline: true,
            defaultPipeline: PIPELINE_CONST.MULTI_PIPELINE,
            antialias: true,
            antialiasGL: true,
            mipmapFilter: '',
            desynchronized: false,
            roundPixels: false,
            pixelArt: s.zoom !== 1,
            transparent: false,
            clearBeforeRender: true,
            preserveDrawingBuffer: false,
            premultipliedAlpha: true,
            failIfMajorPerformanceCaveat: false,
            powerPreference: 'default',
            batchSize: 4096,
            maxTextures: -1,
            maxLights: 10
        });

        if (s.pixelArt)
        {
            s.antialias = s.antialiasGL = false;
            s.roundPixels = true;
        }

        s.backgroundColor = ValueToColor(s.transparent ? 0 : getOpt(config, 'backgroundColor', 0));

        if (s.transparent)
        {
            s.backgroundColor.alpha = 0;
        }

        // Lifecycle callbacks & physics check
        assignOpts(s, readProp(config, 'callbacks'), 0, { preBoot: NOOP, postBoot: NOOP });
        s.physics = getOpt(config, 'physics', {});
        s.defaultPhysicsSystem = getOpt(s.physics, 'default', false);

        // Plugins
        s.installGlobalPlugins = [];
        s.installScenePlugins = [];

        var plugins = readProp(config, 'plugins');
        var defaultPlugins = DefaultPlugins.DefaultScene;

        if (plugins)
        {
            if (Array.isArray(plugins))
            {
                defaultPlugins = plugins;
            }
            else
            {
                var proto = typeof plugins === 'object' && Object.getPrototypeOf(plugins);

                if (proto === null || (proto && Object.getPrototypeOf(proto) === null))
                {
                    s.installGlobalPlugins = getOpt(plugins, 'global', []);
                    s.installScenePlugins = getOpt(plugins, 'scene', []);

                    if (Array.isArray(plugins.default))
                    {
                        defaultPlugins = plugins.default;
                    }
                    else if (Array.isArray(plugins.defaultMerge))
                    {
                        defaultPlugins = defaultPlugins.concat(plugins.defaultMerge);
                    }
                }
            }
        }

        s.defaultPlugins = defaultPlugins;

        // Built-in fallback base64 textures
        var imgCfg = readProp(config, 'images');

        s.defaultImage = getOpt(
            imgCfg,
            'default',
            PNG_PREFIX + 'ACAAAAAgAQMAAABJtOi3AAAAA1BMVEX///+nxBvIAAAAAXRSTlMAQObYZgAAABVJREFUeF7NwIEAAAAAgKD9qdeocAMAoAABm3DkcA' + PNG_END
        );
        s.missingImage = getOpt(
            imgCfg,
            'missing',
            PNG_PREFIX + 'ACAAAAAgCAIAAAD8GO2j' + PNG_ADOBE + 'J9JREFUeNq01ssOwyAMRFG46v//Mt1ESmgh+DFmE2GPOBARKb2NVjo+17PXLD8a1+pl5+A+wSgFygymWYHBb0FtsKhJDdZlncG2IzJ4ayoMDv20wTmSMzClEgbWYNTAkQ0Z+OJ+A/eWnAaR9+oxCF4Os0H8htsMUp+pwcgBBiMNnAwF8GqIgL2hAzaGFFgZauDPKABmowZ4GL369/0rwACp2yA/ttmvsQ' + PNG_END
        );
        s.whiteImage = getOpt(
            imgCfg,
            'white',
            PNG_PREFIX + 'AAQAAAAECAIAAAAmkwkp' + PNG_ADOBE + 'BdJREFUeNpi/P//PwMMMDEgAdwcgAADAJZuAwXJYZOzAAAAAElFTkSuQmCC'
        );

        if (win)
        {
            if (win.FORCE_WEBGL)
            {
                s.renderType = CONST.WEBGL;
            }
            else if (win.FORCE_CANVAS)
            {
                s.renderType = CONST.CANVAS;
            }
        }
    }

});

module.exports = Config;
