import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyHallQuality,
  downgradeQuality,
  effectivePixelRatio,
  HALL_QUALITY_PROFILES,
} from './quality';

describe('classifyHallQuality (低配 GPU 与硬件识别)', () => {
  it('空字符串或未知渲染器保守判为 low', () => {
    assert.equal(classifyHallQuality({ renderer: '' }), 'low');
    assert.equal(classifyHallQuality({ renderer: '   ' }), 'low');
    assert.equal(classifyHallQuality({ renderer: 'Generic Unknown Renderer' }), 'low');
    assert.equal(classifyHallQuality({}), 'low');
  });

  it('软件渲染器判为 low', () => {
    assert.equal(
      classifyHallQuality({ renderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))' }),
      'low',
    );
    assert.equal(classifyHallQuality({ renderer: 'llvmpipe (LLVM 15.0.7, 256 bits)' }), 'low');
    assert.equal(classifyHallQuality({ renderer: 'Microsoft Basic Render Driver' }), 'low');
  });

  it('Intel 核显判为 low', () => {
    assert.equal(
      classifyHallQuality({ renderer: 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)' }),
      'low',
    );
    assert.equal(
      classifyHallQuality({ renderer: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)' }),
      'low',
    );
  });

  it('所有 AMD 核显（Radeon Graphics / Vega / 680M / 780M / 890M / Renoir / Phoenix 等）判为 low', () => {
    const amdIgpus = [
      'ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11)',
      'ANGLE (AMD, AMD Radeon(TM) Vega 8 Graphics)',
      'AMD Radeon R5 Graphics',
      'AMD Radeon 680M',
      'AMD Radeon 780M Graphics',
      'AMD Radeon 890M',
      'AMD Radeon Renoir',
      'AMD Radeon Cezanne',
      'AMD Radeon Rembrandt',
      'AMD Radeon Phoenix',
      'AMD Radeon Hawk Point',
    ];
    for (const renderer of amdIgpus) {
      assert.equal(classifyHallQuality({ renderer, hardwareConcurrency: 16, deviceMemory: 16 }), 'low', renderer);
    }
  });

  it('移动 GPU 判为 low', () => {
    for (const renderer of ['Adreno (TM) 650', 'Mali-G78', 'PowerVR Rogue GE8320', 'Apple GPU']) {
      assert.equal(classifyHallQuality({ renderer, hardwareConcurrency: 8, deviceMemory: 8 }), 'low', renderer);
    }
  });

  it('老旧低端独显（MX / GT / GTX 4-7系 / 9x0M）判为 low', () => {
    const oldGpus = [
      'NVIDIA GeForce MX250',
      'NVIDIA GeForce MX450',
      'NVIDIA GeForce GT 1030',
      'NVIDIA GeForce GT 730',
      'NVIDIA GeForce GTX 750 Ti',
      'NVIDIA GeForce GTX 660',
      'NVIDIA GeForce 940M',
      'NVIDIA GeForce 920M',
    ];
    for (const renderer of oldGpus) {
      assert.equal(classifyHallQuality({ renderer, hardwareConcurrency: 8, deviceMemory: 16 }), 'low', renderer);
    }
  });

  it('CPU 核心数 ≤ 4 或内存 ≤ 4GB 即使配独显也判为 low', () => {
    assert.equal(
      classifyHallQuality({
        renderer: 'NVIDIA GeForce RTX 3060',
        hardwareConcurrency: 4,
        deviceMemory: 16,
      }),
      'low',
    );
    assert.equal(
      classifyHallQuality({
        renderer: 'NVIDIA GeForce RTX 3060',
        hardwareConcurrency: 8,
        deviceMemory: 4,
      }),
      'low',
    );
  });

  it('现代中高端独显与 Apple Silicon 在足够配置下判为 high', () => {
    const highGpus = [
      'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11)',
      'NVIDIA GeForce GTX 1060 6GB',
      'NVIDIA GeForce GTX 1660 SUPER',
      'AMD Radeon RX 6700 XT',
      'AMD Radeon RX 7900 XTX',
      'Apple M2 Pro',
      'Intel Arc A750',
    ];
    for (const renderer of highGpus) {
      assert.equal(classifyHallQuality({ renderer, hardwareConcurrency: 8, deviceMemory: 16 }), 'high', renderer);
    }
  });
});

describe('画质档位配置与工具函数', () => {
  it('medium 档 pixelRatio 为 1.25，low 档在 >1920 高分屏限制到 0.8', () => {
    assert.equal(HALL_QUALITY_PROFILES.medium.pixelRatio, 1.25);
    assert.equal(effectivePixelRatio('low', 1920, 1080), 1);
    assert.equal(effectivePixelRatio('low', 2560, 1440), 0.8);
    assert.equal(effectivePixelRatio('low', 3840, 2160), 0.8);
    assert.equal(effectivePixelRatio('medium', 2560, 1440), 1.25);
  });

  it('downgradeQuality 依次降档 high -> medium -> low -> null', () => {
    assert.equal(downgradeQuality('high'), 'medium');
    assert.equal(downgradeQuality('medium'), 'low');
    assert.equal(downgradeQuality('low'), null);
  });
});
