import { describe, expect, it } from 'vitest'

import {
  activePlugins,
  importManifest,
  pluginIds,
  readRegistry,
} from '../registry'

describe('business plugin registry', () => {
  it('reads legacy UI entries without activating or offering them for installation', () => {
    const retiredIds = [
      'usage-ui',
      'api-keys-ui',
      'marketplace-ui',
      'overview-ui',
    ]
    const legacy = retiredIds.map((id) => ({ id, version: 1, enabled: true }))
    const maintenance = { id: 'maintenance-mode', version: 1, enabled: true }

    expect(readRegistry(JSON.stringify([...legacy, maintenance]))).toEqual([
      ...legacy,
      maintenance,
    ])
    expect(activePlugins([...retiredIds, maintenance.id])).toEqual([
      maintenance.id,
    ])
    for (const id of retiredIds) {
      expect(pluginIds).not.toContain(id)
      expect(importManifest(JSON.stringify({ id, version: 1 }))).toBeNull()
    }
  })

  it('preserves the maintenance model-call switch in the registry', () => {
    const registry = readRegistry(
      JSON.stringify([
        {
          id: 'maintenance-mode',
          version: 1,
          enabled: true,
          allow_model_calls: true,
        },
      ])
    )

    expect(registry).toEqual([
      {
        id: 'maintenance-mode',
        version: 1,
        enabled: true,
        allow_model_calls: true,
      },
    ])
  })

  it('activates the profile redesign only when its installed plugin is enabled', () => {
    expect(activePlugins([])).toEqual([])
    expect(activePlugins(['profile-ui'])).toEqual(['profile-ui'])
    expect(importManifest('{"id":"profile-ui","version":1}')).toEqual({
      id: 'profile-ui',
      version: 1,
    })
  })
})
