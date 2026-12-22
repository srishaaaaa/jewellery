import React, { useState } from 'react'
import BirthdayView from './BirthdayView'
import AnniversaryView from './AnniversaryView'
import MissingDatesView from './MissingDatesView'

type TabType = 'birthday' | 'anniversary' | 'missing'

export default function BirthdayDashboard() {
  const [activeTab, setActiveTab] = useState<TabType>('birthday')

  return (
    <div className="space-y-6">
      {/* Tab Switcher */}
      <div className="inline-flex self-start items-center gap-0.5 rounded-2xl border border-black/10 bg-white p-1.5 shadow-xs overflow-x-auto hide-scrollbar max-w-full shrink-0">
        <button
          onClick={() => setActiveTab('birthday')}
          className={`px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer shrink-0 ${
            activeTab === 'birthday'
              ? 'bg-[#A88426] text-white shadow-sm'
              : 'text-black hover:bg-black/5'
          }`}
        >
          🎂 Birthdays
        </button>
        <button
          onClick={() => setActiveTab('anniversary')}
          className={`px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer shrink-0 ${
            activeTab === 'anniversary'
              ? 'bg-[#A88426] text-white shadow-sm'
              : 'text-black hover:bg-black/5'
          }`}
        >
          💍 Anniversaries
        </button>
        <button
          onClick={() => setActiveTab('missing')}
          className={`px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer shrink-0 ${
            activeTab === 'missing'
              ? 'bg-[#A88426] text-white shadow-sm'
              : 'text-black hover:bg-black/5'
          }`}
        >
          📋 No Dates Saved
        </button>
      </div>

      {/* Tab Content */}
      {activeTab === 'birthday' && <BirthdayView />}
      {activeTab === 'anniversary' && <AnniversaryView />}
      {activeTab === 'missing' && <MissingDatesView />}
    </div>
  )
}
