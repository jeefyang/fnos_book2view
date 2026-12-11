<script setup lang="ts">
import { ref } from "vue";
import { AlertTriangle } from "lucide-vue-next";
import { useDialog } from "../lib/dialog";

defineProps<{
  title: string;
  message: string;
  confirmText?: string;
  danger?: boolean;
}>();

const emit = defineEmits<{ cancel: []; confirm: [] }>();
const modal = ref<HTMLElement | null>(null);
const cancelButton = ref<HTMLElement | null>(null);
useDialog(modal, () => emit("cancel"), { initialFocus: cancelButton });
</script>

<template>
  <Teleport to="body">
    <div class="modal-overlay" @click.self="emit('cancel')">
      <div ref="modal" class="modal" role="dialog" aria-modal="true" tabindex="-1" :aria-label="title">
        <span class="modal-icon" :class="{ danger }">
          <AlertTriangle :size="22" />
        </span>
        <h2>{{ title }}</h2>
        <p>{{ message }}</p>
        <div class="modal-actions">
          <button ref="cancelButton" class="btn btn-ghost" type="button" @click="emit('cancel')">取消</button>
          <button
            class="btn"
            :class="danger ? 'btn-danger' : 'btn-primary'"
            type="button"
            @click="emit('confirm')"
          >
            {{ confirmText || "确认" }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
