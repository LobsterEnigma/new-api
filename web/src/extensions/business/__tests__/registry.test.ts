import { describe, expect, it } from 'vitest'

import { activePlugins, pluginIds, readRegistry } from '../registry'

describe('business plugin registry', () => {
  it('recognizes all five premium interface plugins from status', () => {
    const enabled = [
      'profile-ui',
      'usage-ui',
      'api-keys-ui',
      'marketplace-ui',
      'overview-ui',
    ]

    expect(activePlugins(enabled)).toEqual(enabled)
    expect(pluginIds).toContain('overview-ui')
  })

  it('keeps every premium interface on the original UI when its plugin is disabled', () => {
    const registry = readRegistry(
      JSON.stringify([{ id: 'overview-ui', version: 1, enabled: false }])
    )

    expect(registry?.find((item) => item.id === 'overview-ui')?.enabled).toBe(
      false
    )
    expect(activePlugins([])).toEqual([])
  })
})
