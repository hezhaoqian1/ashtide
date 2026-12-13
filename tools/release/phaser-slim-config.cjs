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
    return (obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined)
        ? obj[key]
        : undefined;
}

function getOpt (primary, key, fallback, secondary)
{
    var val = readProp(primary, key);

    if (val !== undefined)
    {
        return val;
    }

    if (secondary !== undefined)
    {
        val = readProp(secondary, key);

        if (val !== undefined)
        {
            return val;
        }
    }

    return fallback;
}

function assignOpts (target, primary, secondary, defaults)
{
    var keys = Object.keys(defaults);

    for (var i = 0; i < keys.length; i++)
    {
        var k = keys[i];
        target[k] = getOpt(primary, k, defaults[k], secondary);
    }
}

function isPlainObject (obj)
{
    if (!obj || typeof obj !== 'object' || Array.isArray(obj))
    {
        return false;
    }

    var proto = Object.getPrototypeOf(obj);

    return proto === null || Object.getPrototypeOf(proto) === null;
}

var PNG_PREFIX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA';

var Config = new Class({

    initialize:

    function Config (config)
    {
        if (!config || typeof config !== 'object')
        {
            config = {};
        }

        // Scale settings (config.scale.* overrides top-level config.*)
        var scaleCfg = readProp(config, 'scale');
        var scaleObj = (scaleCfg && typeof scaleCfg === 'object') ? scaleCfg : null;

        assignOpts(this, scaleObj, config, {
            width: 1024,
            height: 768,
            zoom: 1,
            parent: undefined,
            expandParent: true,
            autoRound: false,
            autoCenter: 0,
            resizeInterval: 500
        });

        var scaleMode = scaleObj ? getOpt(scaleObj, 'mode', undefined, config) : undefined;
        this.scaleMode = (scaleMode !== undefined) ? scaleMode : getOpt(config, 'scaleMode', 0);

        var scaleMin = readProp(scaleObj, 'min');
        var cfgMin = readProp(config, 'min');
        var scaleMax = readProp(scaleObj, 'max');
        var cfgMax = readProp(config, 'max');
        var scaleSnap = readProp(scaleObj, 'snap');
        var cfgSnap = readProp(config, 'snap');

        this.minWidth = getOpt(scaleMin, 'width', 0, cfgMin);
        this.minHeight = getOpt(scaleMin, 'height', 0, cfgMin);
        this.maxWidth = getOpt(scaleMax, 'width', 0, cfgMax);
        this.maxHeight = getOpt(scaleMax, 'height', 0, cfgMax);
        this.snapWidth = getOpt(scaleSnap, 'width', 0, cfgSnap);
        this.snapHeight = getOpt(scaleSnap, 'height', 0, cfgSnap);

        // Core & DOM
        this.renderType = getOpt(config, 'type', CONST.AUTO);
        this.sceneConfig = getOpt(config, 'scene', null);
        assignOpts(this, config, undefined, {
            canvas: null,
            context: null,
            canvasStyle: null,
            customEnvironment: false,
            autoFocus: true,
            disableContextMenu: false,
            fps: null
        });
        this.domCreateContainer = getOpt(readProp(config, 'dom'), 'createContainer', false);

        // Input
        var inputCfg = readProp(config, 'input');
        var inObj = (inputCfg && typeof inputCfg === 'object') ? inputCfg : null;
        var win = (typeof window !== 'undefined') ? window : null;

        var kbCfg = readProp(inObj, 'keyboard');
        this.inputKeyboard = (kbCfg !== undefined) ? kbCfg : true;
        this.inputKeyboardEventTarget = getOpt(kbCfg, 'target', win);
        this.inputKeyboardCapture = getOpt(kbCfg, 'capture', []);

        var mouseCfg = readProp(inObj, 'mouse');
        this.inputMouse = (mouseCfg !== undefined) ? mouseCfg : true;
        this.inputMouseEventTarget = getOpt(mouseCfg, 'target', null);
        this.inputMousePreventDefaultDown = getOpt(mouseCfg, 'preventDefaultDown', true);
        this.inputMousePreventDefaultUp = getOpt(mouseCfg, 'preventDefaultUp', true);
        this.inputMousePreventDefaultMove = getOpt(mouseCfg, 'preventDefaultMove', true);
        this.inputMousePreventDefaultWheel = getOpt(mouseCfg, 'preventDefaultWheel', true);

        var touchCfg = readProp(inObj, 'touch');
        this.inputTouch = (touchCfg !== undefined) ? touchCfg : Boolean(Device && Device.input && Device.input.touch);
        this.inputTouchEventTarget = getOpt(touchCfg, 'target', null);
        this.inputTouchCapture = getOpt(touchCfg, 'capture', true);

        this.inputActivePointers = getOpt(inObj, 'activePointers', 1);
        this.inputSmoothFactor = getOpt(inObj, 'smoothFactor', 0);
        this.inputWindowEvents = getOpt(inObj, 'windowEvents', true);

        // Render settings (config.render.* overrides top-level config.*)
        var renderCfg = readProp(config, 'render');
        var renderObj = (renderCfg && typeof renderCfg === 'object') ? renderCfg : null;

        assignOpts(this, renderObj, config, {
            pipeline: null,
            autoMobilePipeline: true,
            defaultPipeline: PIPELINE_CONST.MULTI_PIPELINE,
            antialias: true,
            antialiasGL: true,
            mipmapFilter: '',
            desynchronized: false,
            roundPixels: false,
            pixelArt: this.zoom !== 1,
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

        if (this.pixelArt)
        {
            this.antialias = false;
            this.antialiasGL = false;
            this.roundPixels = true;
        }

        this.backgroundColor = ValueToColor(getOpt(config, 'backgroundColor', 0));

        if (this.transparent)
        {
            this.backgroundColor = ValueToColor(0x000000);
            this.backgroundColor.alpha = 0;
        }

        // Lifecycle callbacks & physics check
        var cbCfg = readProp(config, 'callbacks');
        this.preBoot = getOpt(cbCfg, 'preBoot', NOOP);
        this.postBoot = getOpt(cbCfg, 'postBoot', NOOP);
        this.defaultPhysicsSystem = getOpt(readProp(config, 'physics'), 'default', false);

        // Plugins
        this.installGlobalPlugins = [];
        this.installScenePlugins = [];

        var plugins = readProp(config, 'plugins');
        var defaultPlugins = DefaultPlugins.DefaultScene;

        if (plugins)
        {
            if (Array.isArray(plugins))
            {
                defaultPlugins = plugins;
            }
            else if (isPlainObject(plugins))
            {
                this.installGlobalPlugins = getOpt(plugins, 'global', []);
                this.installScenePlugins = getOpt(plugins, 'scene', []);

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

        this.defaultPlugins = defaultPlugins;

        // Built-in fallback base64 textures
        var imgCfg = readProp(config, 'images');
        this.defaultImage = getOpt(
            imgCfg,
            'default',
            PNG_PREFIX + 'ACAAAAAgAQMAAABJtOi3AAAAA1BMVEX///+nxBvIAAAAAXRSTlMAQObYZgAAABVJREFUeF7NwIEAAAAAgKD9qdeocAMAoAABm3DkcAAAAABJRU5ErkJggg=='
        );
        this.missingImage = getOpt(
            imgCfg,
            'missing',
            PNG_PREFIX + 'ACAAAAAgCAIAAAD8GO2jAAAAGXRFWHRTb2Z0d2FyZQBBZG9iZSBJbWFnZVJlYWR5ccllPAAAAJ9JREFUeNq01ssOwyAMRFG46v//Mt1ESmgh+DFmE2GPOBARKb2NVjo+17PXLD8a1+pl5+A+wSgFygymWYHBb0FtsKhJDdZlncG2IzJ4ayoMDv20wTmSMzClEgbWYNTAkQ0Z+OJ+A/eWnAaR9+oxCF4Os0H8htsMUp+pwcgBBiMNnAwF8GqIgL2hAzaGFFgZauDPKABmowZ4GL369/0rwACp2yA/ttmvsQAAAABJRU5ErkJggg=='
        );
        this.whiteImage = getOpt(
            imgCfg,
            'white',
            PNG_PREFIX + 'AAQAAAAECAIAAAAmkwkpAAAAGXRFWHRTb2Z0d2FyZQBBZG9iZSBJbWFnZVJlYWR5ccllPAAAABdJREFUeNpi/P//PwMMMDEgAdwcgAADAJZuAwXJYZOzAAAAAElFTkSuQmCC'
        );

        if (win)
        {
            if (win.FORCE_WEBGL)
            {
                this.renderType = CONST.WEBGL;
            }
            else if (win.FORCE_CANVAS)
            {
                this.renderType = CONST.CANVAS;
            }
        }
    }

});

module.exports = Config;
