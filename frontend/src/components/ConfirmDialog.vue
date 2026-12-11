<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import { confirmState, settleConfirm } from '@/ui/confirm';

const cancelButton = ref<HTMLButtonElement | null>(null);

watch(
  () => confirmState.open,
  async (open) => {
    if (!open) return;
    await nextTick();
    // 默认聚焦「取消」，避免误触破坏性操作
    cancelButton.value?.focus();
  },
);
</script>

<template>
  <Teleport to="body">
    <div v-if="confirmState.open" class="modal-mask" @click.self="settleConfirm(false)">
      <div
        class="modal-card confirm-card"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-message"
        @keydown.esc.prevent="settleConfirm(false)"
      >
        <h3 id="confirm-title">{{ confirmState.title }}</h3>
        <p id="confirm-message" class="confirm-message">{{ confirmState.message }}</p>
        <div class="modal-actions">
          <button ref="cancelButton" class="btn" @click="settleConfirm(false)">
            {{ confirmState.cancelText }}
          </button>
          <button
            class="btn"
            :class="confirmState.danger ? 'btn-danger' : 'btn-primary'"
            @click="settleConfirm(true)"
          >
            {{ confirmState.confirmText }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.confirm-card {
  max-width: 430px;
}
.confirm-message {
  color: var(--muted);
  font-size: 14px;
  line-height: 1.7;
  white-space: pre-line;
}
</style>