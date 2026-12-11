<script setup lang="ts">
import { AlertCircle, CheckCircle2, Info, X } from "lucide-vue-next";
import { useToast } from "../lib/toast";

const { toasts, dismiss } = useToast();
</script>

<template>
  <Teleport to="body">
    <div class="toast-host" aria-live="polite" aria-atomic="false">
      <TransitionGroup name="toast">
        <div
          v-for="item in toasts"
          :key="item.id"
          class="toast"
          :class="item.tone"
          role="status"
        >
          <CheckCircle2 v-if="item.tone === 'success'" :size="17" />
          <AlertCircle v-else-if="item.tone === 'error'" :size="17" />
          <Info v-else :size="17" />
          <span>{{ item.message }}</span>
          <button type="button" class="toast-close" title="关闭" @click="dismiss(item.id)">
            <X :size="14" />
          </button>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>
