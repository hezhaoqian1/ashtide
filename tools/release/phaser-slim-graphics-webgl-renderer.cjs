/**
 * Slim GameObjects.Graphics WebGL Renderer for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Paired in lockstep with `phaser-slim-graphics.cjs`: implements all 10 live `Commands.*`
 * opcodes (`BEGIN_PATH`, `CLOSE_PATH`, `FILL_PATH`, `STROKE_PATH`, `LINE_STYLE`, `FILL_STYLE`,
 * `FILL_RECT`, `FILL_TRIANGLE`, `LINE_TO`, `MOVE_TO`) while dropping 9 pruned opcodes (`ARC`,
 * `GRADIENT_FILL_STYLE`, `GRADIENT_LINE_STYLE`, `STROKE_TRIANGLE`, `SAVE`, `RESTORE`,
 * `TRANSLATE`, `SCALE`, `ROTATE`) and the unused `matrixStack`.
 *
 * Any pruned opcode injected directly into `commandBuffer` fails loudly while still running
 * `renderer.pipelines.postBatch(src)` in `finally`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Commands = require('phaser/src/gameobjects/graphics/Commands.js');
var GetCalcMatrix = require('phaser/src/gameobjects/GetCalcMatrix.js');
var TransformMatrix = require('phaser/src/gameobjects/components/TransformMatrix.js');
var Utils = require('phaser/src/renderer/webgl/Utils.js');

var Point = function (x, y, width)
{
    this.x = x;
    this.y = y;
    this.width = width;
};

var Path = function (x, y, width)
{
    this.points = [ new Point(x, y, width) ];
    this.pointsLength = 1;
};

var tempMatrix = new TransformMatrix();

var GraphicsWebGLRenderer = function (renderer, src, camera, parentMatrix)
{
    var commands = src.commandBuffer;

    if (commands.length === 0)
    {
        return;
    }

    camera.addToRenderList(src);

    var pipeline = renderer.pipelines.set(src.pipeline, src);

    renderer.pipelines.preBatch(src);

    try
    {
        var calcMatrix = GetCalcMatrix(src, camera, parentMatrix).calc;
        var currentMatrix = tempMatrix.loadIdentity();
        var alpha = camera.alpha * src.alpha;

        var lineWidth = 1;
        var fillTint = pipeline.fillTint;
        var strokeTint = pipeline.strokeTint;
        var getTint = Utils.getTintAppendFloatAlpha;

        var path = [];
        var pathIndex = 0;
        var pathOpen = true;
        var lastPath = null;

        for (var cmdIndex = 0; cmdIndex < commands.length; cmdIndex++)
        {
            var cmd = commands[cmdIndex];

            switch (cmd)
            {
                case Commands.BEGIN_PATH:
                {
                    path.length = 0;
                    lastPath = null;
                    pathOpen = true;
                    break;
                }

                case Commands.CLOSE_PATH:
                {
                    pathOpen = false;

                    if (lastPath && lastPath.points.length)
                    {
                        lastPath.points.push(lastPath.points[0]);
                    }
                    break;
                }

                case Commands.FILL_PATH:
                {
                    for (pathIndex = 0; pathIndex < path.length; pathIndex++)
                    {
                        pipeline.batchFillPath(
                            path[pathIndex].points,
                            currentMatrix,
                            calcMatrix
                        );
                    }
                    break;
                }

                case Commands.STROKE_PATH:
                {
                    for (pathIndex = 0; pathIndex < path.length; pathIndex++)
                    {
                        pipeline.batchStrokePath(
                            path[pathIndex].points,
                            lineWidth,
                            pathOpen,
                            currentMatrix,
                            calcMatrix
                        );
                    }
                    break;
                }

                case Commands.LINE_STYLE:
                {
                    lineWidth = commands[++cmdIndex];
                    var strokeColor = commands[++cmdIndex];
                    var strokeAlpha = commands[++cmdIndex] * alpha;
                    var strokeTintColor = getTint(strokeColor, strokeAlpha);
                    strokeTint.TL = strokeTintColor;
                    strokeTint.TR = strokeTintColor;
                    strokeTint.BL = strokeTintColor;
                    strokeTint.BR = strokeTintColor;
                    break;
                }

                case Commands.FILL_STYLE:
                {
                    var fillColor = commands[++cmdIndex];
                    var fillAlpha = commands[++cmdIndex] * alpha;
                    var fillTintColor = getTint(fillColor, fillAlpha);
                    fillTint.TL = fillTintColor;
                    fillTint.TR = fillTintColor;
                    fillTint.BL = fillTintColor;
                    fillTint.BR = fillTintColor;
                    break;
                }

                case Commands.FILL_RECT:
                {
                    pipeline.batchFillRect(
                        commands[++cmdIndex],
                        commands[++cmdIndex],
                        commands[++cmdIndex],
                        commands[++cmdIndex],
                        currentMatrix,
                        calcMatrix
                    );
                    break;
                }

                case Commands.FILL_TRIANGLE:
                {
                    pipeline.batchFillTriangle(
                        commands[++cmdIndex],
                        commands[++cmdIndex],
                        commands[++cmdIndex],
                        commands[++cmdIndex],
                        commands[++cmdIndex],
                        commands[++cmdIndex],
                        currentMatrix,
                        calcMatrix
                    );
                    break;
                }

                case Commands.LINE_TO:
                {
                    if (lastPath !== null)
                    {
                        lastPath.points.push(new Point(commands[++cmdIndex], commands[++cmdIndex], lineWidth));
                    }
                    else
                    {
                        lastPath = new Path(commands[++cmdIndex], commands[++cmdIndex], lineWidth);
                        path.push(lastPath);
                    }
                    break;
                }

                case Commands.MOVE_TO:
                {
                    lastPath = new Path(commands[++cmdIndex], commands[++cmdIndex], lineWidth);
                    path.push(lastPath);
                    break;
                }

                default:
                {
                    throw new Error(
                        '[Ashtide Phaser Slim] GameObjects.Graphics.renderWebGL(cmd=' +
                            String(cmd) +
                            ') is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable pruned Graphics commands.'
                    );
                }
            }
        }
    }
    finally
    {
        renderer.pipelines.postBatch(src);
    }
};

module.exports = GraphicsWebGLRenderer;
