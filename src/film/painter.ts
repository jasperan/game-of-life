// Draws one frame of a FilmScene at any size: cells and tube in WebGL, words on top in 2D.

import { ruleToString } from '../core/life.ts';
import { FieldRenderer } from '../render/renderer.ts';
import { drawOverlay } from './overlay.ts';
import type { FilmScene } from './scene.ts';

export class FilmPainter {
  readonly canvas: HTMLCanvasElement;
  private readonly field: FieldRenderer;
  private readonly ctx: CanvasRenderingContext2D;

  constructor(canvas: HTMLCanvasElement = document.createElement('canvas')) {
    this.canvas = canvas;
    this.field = new FieldRenderer(document.createElement('canvas'));
    this.ctx = canvas.getContext('2d')!;
  }

  draw(scene: FilmScene, time: number, width: number, height: number, clear = false): void {
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.field.resize(width, height);
    const frame = scene.frameAt(time);
    this.field.drawFilm(scene.viewAt(scene.genAt(time), width, height), frame.layers, clear);
    if (clear) this.ctx.clearRect(0, 0, width, height);
    this.ctx.drawImage(this.field.canvas, 0, 0);
    if (scene.spec.showText) {
      drawOverlay(this.ctx, width, height, { title: scene.spec.title, gen: scene.spec.loop ? null : frame.gen, rule: ruleToString(scene.run.rule), caption: frame.caption });
    }
  }

  dispose(): void { this.field.dispose(); }
}
