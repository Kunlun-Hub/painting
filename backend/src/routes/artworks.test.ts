import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { validateCanvasJson } from './artworks.js';

function stampStroke(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    tool: 'brush',
    color: '#e8734a',
    width: 8,
    opacity: 1,
    points: [10, 10, 20, 20],
    style: 'stamp',
    shape: 'star',
    spacing: 0.05,
    stampRotation: 30,
    stampJitter: 45,
    stampSizeJitter: 0.3,
    ...extra,
  };
}

function firstStroke(raw: Record<string, unknown>): Record<string, unknown> {
  const out = JSON.parse(validateCanvasJson(JSON.stringify(raw))) as {
    strokes: Array<Record<string, unknown>>;
  };
  return out.strokes[0];
}

describe('validateCanvasJson 笔刷样式', () => {
  it('保留方笔与形状笔样式，不再回退成 pen', () => {
    assert.equal(firstStroke({ strokes: [stampStroke()] }).style, 'stamp');
    assert.equal(
      firstStroke({ strokes: [stampStroke({ style: 'square' })] }).style,
      'square',
    );
  });

  it('保留形状笔的图章与间距参数（支持很小的间距）', () => {
    const stroke = firstStroke({ strokes: [stampStroke()] });
    assert.equal(stroke.shape, 'star');
    assert.equal(stroke.spacing, 0.05);
    assert.equal(stroke.stampRotation, 30);
    assert.equal(stroke.stampJitter, 45);
    assert.equal(stroke.stampSizeJitter, 0.3);
  });

  it('非法形状回退为圆形，间距被限制在合理范围', () => {
    const stroke = firstStroke({
      strokes: [stampStroke({ shape: 'not-a-shape', spacing: -3 })],
    });
    assert.equal(stroke.shape, 'circle');
    assert.equal(stroke.spacing, 0.02);
  });

  it('未知样式仍回退为 pen，避免渲染异常', () => {
    const stroke = firstStroke({ strokes: [stampStroke({ style: 'unknown' })] });
    assert.equal(stroke.style, 'pen');
    assert.equal('shape' in stroke, false);
  });
});
