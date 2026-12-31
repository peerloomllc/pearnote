// About > Open source licenses: the packages in the app with the full text of their
// licenses, one row per license. The list comes from scripts/licenses.mjs.

import { useState } from 'react'
import { CaretDown, CaretRight } from '@phosphor-icons/react'
import { Sheet } from './Devices.jsx'

const LICENSES = typeof __LICENSES__ === 'object' ? __LICENSES__ : []

export default function Licenses ({ onClose }) {
  const [shown, setShown] = useState(null)
  return (
    <Sheet title='Open source licenses' onClose={onClose}>
      {LICENSES.map(({ license, texts }) => {
        const on = shown === license
        return (
          <div key={license}>
            <button className='menu-item' aria-expanded={on} onClick={() => setShown(on ? null : license)}>
              <span style={{ flex: 1 }}>{license}</span>
              <span className='muted'>{texts.reduce((n, t) => n + t.packages.length, 0)}</span>
              {on ? <CaretDown size={20} /> : <CaretRight size={20} />}
            </button>
            {on && texts.map((t) => (
              <div key={t.packages[0]} className='license'>
                <b>{t.packages.join('\n')}</b>
                {t.text}
              </div>
            ))}
          </div>
        )
      })}
      <div className='btn-pair'><button className='btn' onClick={onClose}>OK</button></div>
    </Sheet>
  )
}
