<script lang="ts">
export default { name: 'JwtIdenticon' }
</script>

<script setup lang="ts">
import { computed } from 'vue'
import { identicon } from '../core'

const props = withDefaults(defineProps<{ token?: string; cells?: number[]; size?: number }>(), {
  token: undefined,
  cells: undefined,
  size: 18,
})

const grid = computed(() => props.cells ?? (props.token ? identicon(props.token) : []))
</script>

<template>
  <span class="idt" :style="{ width: size + 'px', height: size + 'px' }" aria-hidden="true">
    <i
      v-for="(c, i) in grid.slice(0, 9)"
      :key="i"
      :style="c >= 0 ? { background: `var(--identicon-${c % 6})` } : undefined"
    />
  </span>
</template>

<style scoped>
.idt {
  flex: none;
  border-radius: var(--radius-sm);
  background: var(--identicon-bg);
  box-shadow: inset 0 0 0 1px var(--border-strong);
  padding: var(--space-0_5);
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  grid-template-rows: repeat(3, 1fr);
  gap: 1px;
}
.idt i {
  display: block;
  border-radius: 1px;
  background: var(--white-a04);
}
</style>
