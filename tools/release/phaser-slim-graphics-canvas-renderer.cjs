/**
 * Slim GameObjects.Graphics Canvas2D Renderer for Phaser 3.90 (ASHTIDE_PHASER_MODE=slim).
 *
 * Paired in lockstep with `phaser-slim-graphics.cjs` (also invoked live by
 * `Graphics.generateTexture()` and Canvas2D fallback mode): implements all 10 live
 * `Commands.*` opcodes (`BEGIN_PATH`, `CLOSE_PATH`, `FILL_PATH`, `STROKE_PATH`, `LINE_STYLE`,
 * `FILL_STYLE`, `FILL_RECT`, `FILL_TRIANGLE`, `LINE_TO`, `MOVE_TO`) while dropping 11 pruned
 * opcodes (`ARC`, `STROKE_TRIANGLE`, `LINE_FX_TO`, `MOVE_FX_TO`, `SAVE`, `RESTORE`,
 * `TRANSLATE`, `SCALE`, `ROTATE`, `GRADIENT_FILL_STYLE`, `GRADIENT_LINE_STYLE`).
 *
 * Wraps drawing in `try/finally { ctx.restore(); }` so any throw (including a pruned opcode
 * injected directly into `commandBuffer`) never leaks `SetTransform`'s `ctx.save()`.
 *
 * Escape hatch: build with ASHTIDE_PHASER_MODE=full to bundle stock Phaser 3.90 untouched.
 */

'use strict';

var Commands = require('phaser/src/gameobjects/graphics/Commands.js');
var SetTransform = require('phaser/src/renderer/canvas/utils/SetTransform.js');

var GraphicsCanvasRenderer = function (renderer, src, camera, parentMatrix, renderTargetCtx, allowClip)
{
    var commandBuffer = src.commandBuffer;
    var commandBufferLength = commandBuffer.length;

    if (commandBufferLength === 0)
    {
        return;
    }

    var ctx = renderTargetCtx || renderer.currentContext;

    if (!SetTransform(renderer, ctx, src, camera, parentMatrix))
    {
        return;
    }

    try
    {
        camera.addToRenderList(src);

        var lineColor = 0;
        var fillColor = 0;

        ctx.beginPath();

        for (var index = 0; index < commandBufferLength; ++index)
        {
            var commandID = commandBuffer[index];

            switch (commandID)
            {
                case Commands.LINE_STYLE:
                    ctx.lineWidth = commandBuffer[index + 1];
                    lineColor = commandBuffer[index + 2];
                    ctx.strokeStyle =
                        'rgba(' +
                        ((lineColor & 0xFF0000) >>> 16) + ',' +
                        ((lineColor & 0xFF00) >>> 8) + ',' +
                        (lineColor & 0xFF) + ',' +
                        commandBuffer[index + 3] + ')';
                    index += 3;
                    break;

                case Commands.FILL_STYLE:
                    fillColor = commandBuffer[index + 1];
                    ctx.fillStyle =
                        'rgba(' +
                        ((fillColor & 0xFF0000) >>> 16) + ',' +
                        ((fillColor & 0xFF00) >>> 8) + ',' +
                        (fillColor & 0xFF) + ',' +
                        commandBuffer[index + 2] + ')';
                    index += 2;
                    break;

                case Commands.BEGIN_PATH:
                    if (!allowClip)
                    {
                        ctx.beginPath();
                    }
                    break;

                case Commands.CLOSE_PATH:
                    ctx.closePath();
                    break;

                case Commands.FILL_PATH:
                    if (!allowClip)
                    {
                        ctx.fill();
                    }
                    break;

                case Commands.STROKE_PATH:
                    if (!allowClip)
                    {
                        ctx.stroke();
                    }
                    break;

                case Commands.FILL_RECT:
                    if (!allowClip)
                    {
                        ctx.fillRect(
                            commandBuffer[index + 1],
                            commandBuffer[index + 2],
                            commandBuffer[index + 3],
                            commandBuffer[index + 4]
                        );
                    }
                    else
                    {
                        ctx.rect(
                            commandBuffer[index + 1],
                            commandBuffer[index + 2],
                            commandBuffer[index + 3],
                            commandBuffer[index + 4]
                        );
                    }
                    index += 4;
                    break;

                case Commands.FILL_TRIANGLE:
                    if (!allowClip)
                    {
                        ctx.beginPath();
                    }
                    ctx.moveTo(commandBuffer[index + 1], commandBuffer[index + 2]);
                    ctx.lineTo(commandBuffer[index + 3], commandBuffer[index + 4]);
                    ctx.lineTo(commandBuffer[index + 5], commandBuffer[index + 6]);
                    ctx.closePath();
                    if (!allowClip)
                    {
                        ctx.fill();
                    }
                    index += 6;
                    break;

                case Commands.LINE_TO:
                    ctx.lineTo(commandBuffer[index + 1], commandBuffer[index + 2]);
                    index += 2;
                    break;

                case Commands.MOVE_TO:
                    ctx.moveTo(commandBuffer[index + 1], commandBuffer[index + 2]);
                    index += 2;
                    break;

                default:
                    throw new Error(
                        '[Ashtide Phaser Slim] GameObjects.Graphics.renderCanvas(cmd=' +
                            String(commandID) +
                            ') is pruned in ASHTIDE_PHASER_MODE=slim. Rebuild with ASHTIDE_PHASER_MODE=full to enable pruned Graphics commands.'
                    );
            }
        }
    }
    finally
    {
        ctx.restore();
    }
};

module.exports = GraphicsCanvasRenderer;
