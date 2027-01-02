import { describe, expect, it } from 'vitest'

import {
  activePlugins,
  importManifest,
  pluginIds,
  readRegistry,
} from '../registry'

describe('business plugin registry', () => {
  it('keeps only retired overview entries inactive', () => {
    const retiredIds = ['overview-ui']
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

  it('activates visual plugins only when they are enabled', () => {
    expect(importManifest('{"id":"marketplace-ui","version":1}')).toEqual({
      id: 'marketplace-ui',
      version: 1,
    })
    expect(activePlugins(['marketplace-ui'])).toEqual(['marketplace-ui'])
    expect(activePlugins([])).toEqual([])
    expect(activePlugins(['profile-ui'])).toEqual(['profile-ui'])
    expect(importManifest('{"id":"profile-ui","version":1}')).toEqual({
      id: 'profile-ui',
      version: 1,
    })
    expect(activePlugins(['usage-ui', 'api-keys-ui'])).toEqual([
      'usage-ui',
      'api-keys-ui',
    ])
    expect(importManifest('{"id":"usage-ui","version":1}')).toEqual({
      id: 'usage-ui',
      version: 1,
    })
  })
})
