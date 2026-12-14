<script setup lang="ts">
import { computed } from 'vue';
import { TOWN_ICONS, type TownIconName } from '@/town/townIcons';

const props = withDefaults(
  defineProps<{
    name: TownIconName;
    size?: number;
    strokeWidth?: number;
    filled?: boolean;
  }>(),
  {
    size: 15,
    strokeWidth: 1.8,
    filled: false,
  },
);

const shapes = computed(() => TOWN_ICONS[props.name] ?? TOWN_ICONS['help-circle']);
</script>

<template>
  <svg
    class="town-icon"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    :fill="filled ? 'currentColor' : 'none'"
    stroke="currentColor"
    :stroke-width="strokeWidth"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <template v-for="(shape, idx) in shapes" :key="idx">
      <path
        v-if="shape.tag === 'path'"
        :d="shape.d"
        :fill="shape.fill || filled ? 'currentColor' : 'none'"
      />
      <circle
        v-else-if="shape.tag === 'circle'"
        :cx="shape.cx"
        :cy="shape.cy"
        :r="shape.r"
        :fill="shape.fill || filled ? 'currentColor' : 'none'"
      />
      <ellipse
        v-else-if="shape.tag === 'ellipse'"
        :cx="shape.cx"
        :cy="shape.cy"
        :rx="shape.rx"
        :ry="shape.ry"
        :fill="shape.fill || filled ? 'currentColor' : 'none'"
      />
      <rect
        v-else-if="shape.tag === 'rect'"
        :x="shape.x"
        :y="shape.y"
        :width="shape.width"
        :height="shape.height"
        :rx="shape.rx"
        :fill="shape.fill || filled ? 'currentColor' : 'none'"
      />
      <line
        v-else-if="shape.tag === 'line'"
        :x1="shape.x1"
        :y1="shape.y1"
        :x2="shape.x2"
        :y2="shape.y2"
      />
      <polyline
        v-else-if="shape.tag === 'polyline'"
        :points="shape.points"
        :fill="shape.fill || filled ? 'currentColor' : 'none'"
      />
      <polygon
        v-else-if="shape.tag === 'polygon'"
        :points="shape.points"
        :fill="shape.fill || filled ? 'currentColor' : 'none'"
      />
    </template>
  </svg>
</template>

<style scoped>
.town-icon {
  display: inline-block;
  flex: none;
  vertical-align: -0.16em;
}
</style>
