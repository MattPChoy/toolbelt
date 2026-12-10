import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import HistorySidebar from './view/HistorySidebar.vue'

function mountSidebar(total = 2) {
  return mount(HistorySidebar, {
    props: {
      groups: [],
      total,
      selectedId: null,
      now: 0,
      query: '',
      filter: 'all' as const,
      mod: 'Ctrl',
    },
    attachTo: document.body,
  })
}
const clearBtn = (w: ReturnType<typeof mountSidebar>) =>
  w.findAll('button').find((b) => b.text() === 'Clear history…')!

describe('HistorySidebar clear history', () => {
  it('opens the confirm from the footer button, with no menu', async () => {
    const w = mountSidebar()
    expect(w.find('[role="alertdialog"]').exists()).toBe(false)
    await clearBtn(w).trigger('click')
    expect(w.find('[role="alertdialog"]').text()).toContain('Delete all 2 saved tokens?')
    expect(w.find('[role="menu"]').exists()).toBe(false)
    expect(w.text()).not.toContain('coming soon')
    await clearBtn(w).trigger('click')
    expect(w.find('[role="alertdialog"]').exists()).toBe(false)
    w.unmount()
  })
  it('Cancel closes without clearing; closeConfirm reports whether it closed', async () => {
    const w = mountSidebar()
    const vm = w.vm as unknown as { closeConfirm: () => boolean }
    expect(vm.closeConfirm()).toBe(false)
    await clearBtn(w).trigger('click')
    await w
      .findAll('button')
      .find((b) => b.text() === 'Cancel')!
      .trigger('click')
    expect(w.find('[role="alertdialog"]').exists()).toBe(false)
    expect(w.emitted('clear')).toBeUndefined()
    await clearBtn(w).trigger('click')
    expect(vm.closeConfirm()).toBe(true)
    await w.vm.$nextTick()
    expect(w.find('[role="alertdialog"]').exists()).toBe(false)
    expect(vm.closeConfirm()).toBe(false)
    w.unmount()
  })
  it('Delete all emits clear once and closes', async () => {
    const w = mountSidebar()
    await clearBtn(w).trigger('click')
    await w
      .findAll('button')
      .find((b) => b.text() === 'Delete all')!
      .trigger('click')
    expect(w.emitted('clear')).toHaveLength(1)
    expect(w.find('[role="alertdialog"]').exists()).toBe(false)
    w.unmount()
  })
  it('is disabled with no history', () => {
    const w = mountSidebar(0)
    expect(clearBtn(w).attributes('disabled')).toBeDefined()
    w.unmount()
  })
})
