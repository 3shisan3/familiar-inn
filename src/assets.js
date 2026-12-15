import { TILE_SIZE, TILEMAP_COLS } from './config.js';

export class SpriteAtlas {
  constructor() {
    this.tilemap = null;
    this.ready = false;
  }

  async load() {
    this.tilemap = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = (err) => reject(err);
      img.src = 'assets/sprites/tiny-dungeon/tilemap_packed.png';
    });
    this.ready = true;
  }

  drawTile(ctx, tileId, dx, dy, drawW, drawH = drawW) {
    if (!this.ready || !this.tilemap) return;
    const col = tileId % TILEMAP_COLS;
    const row = Math.floor(tileId / TILEMAP_COLS);
    ctx.drawImage(
      this.tilemap,
      col * TILE_SIZE,
      row * TILE_SIZE,
      TILE_SIZE,
      TILE_SIZE,
      Math.round(dx),
      Math.round(dy),
      Math.round(drawW),
      Math.round(drawH),
    );
  }
}
