import { useState } from 'react'
import { Cake, CalendarX, Heart, Plus } from 'lucide-react'
import BirthdayView from './BirthdayView'
import AnniversaryView from './AnniversaryView'
import MissingDatesView from './MissingDatesView'
import { CustomerFormModal } from './CustomerFormModal'

type TabType = 'birthday' | 'anniversary' | 'missing'

const TABS = [
  { id: 'birthday' as const, label: 'Birthdays', Icon: Cake },
  { id: 'anniversary' as const, label: 'Anniversaries', Icon: Heart },
  { id: 'missing' as const, label: 'No Dates Saved', Icon: CalendarX },
]

export default function BirthdayDashboard() {
  const [activeTab, setActiveTab] = useState<TabType>('birthday')
  const [adding, setAdding] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)

  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-5 pb-8">
      {adding && (
        <CustomerFormModal customer={null} onClose={() => setAdding(false)}
          onSaved={() => { setAdding(false); setReloadKey((k) => k + 1) }} />
      )}

      <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4">
        <div className="min-w-0 xl:shrink-0">
          <h2 className="text-[28px] font-black text-black tracking-tight leading-tight whitespace-nowrap">Special Occasions</h2>
          <p className="text-xs text-black/70 font-semibold mt-1">Never miss a birthday or anniversary. Send a personal offer on WhatsApp in one tap.</p>
        </div>
        <div className="flex flex-wrap 2xl:flex-nowrap items-center gap-2.5 w-full xl:w-auto xl:justify-end">
          <div className="inline-flex items-center gap-0.5 rounded-xl bg-[#F3F4F6] p-1">
            {TABS.map(({ id, label, Icon }) => (
              <button key={id} type="button" onClick={() => setActiveTab(id)}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-[11px] uppercase tracking-wider transition-all cursor-pointer ${activeTab === id ? 'bg-white font-black text-black shadow-xs' : 'font-bold text-black/55 hover:text-black'}`}>
                <Icon size={13} className={activeTab === id ? 'text-[#A88426]' : ''} /> {label}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setAdding(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#A88426] px-5 py-2.5 text-[11px] font-black uppercase tracking-wider text-white shadow-sm hover:bg-[#8A6A1E] cursor-pointer">
            <Plus size={14} /> Add Customer
          </button>
        </div>
      </div>

      <div key={reloadKey}>
        {activeTab === 'birthday' && <BirthdayView />}
        {activeTab === 'anniversary' && <AnniversaryView />}
        {activeTab === 'missing' && <MissingDatesView />}
      </div>
    </div>
  )
}
