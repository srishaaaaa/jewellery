import { useEffect, useState } from 'react'
import { Download, Smartphone } from 'lucide-react'
import { canInstall, promptInstall, subscribeInstall } from '../lib/installPrompt'

/** "Install <shop>" banner (IGMOLS style). Used on the login page only. */
export function InstallBanner({ shopName, logo }: { shopName: string; logo?: string }) {
  const [available, setAvailable] = useState(canInstall)

  useEffect(() => subscribeInstall(() => setAvailable(canInstall())), [])

  if (!available) return null

  return (
    <div className="fixed bottom-3 left-3 right-3 sm:left-auto sm:right-6 sm:bottom-6 z-50 rounded-2xl border border-[#A88426]/60 bg-[#121110]/95 p-3 pr-3.5 flex items-center gap-3.5 shadow-[0_18px_45px_-12px_rgba(0,0,0,0.8)] backdrop-blur w-auto sm:max-w-[360px] print:hidden">
      <div className="w-11 h-11 rounded-full bg-black ring-1 ring-[#D4AF37]/60 flex items-center justify-center shrink-0 overflow-hidden">
        {logo ? <img src={logo} alt="" className="w-full h-full object-contain p-1" /> : <Smartphone className="w-4 h-4 sm:w-5 sm:h-5 text-white" />}
      </div>
      <div className="flex-1 min-w-0">
        <h4 className="text-[11px] font-black uppercase tracking-wider text-[#F6EBD0] truncate">Install {shopName}</h4>
        <p className="text-[10px] text-white/55 font-semibold truncate">Add app for fast offline access</p>
      </div>
      <button
        type="button"
        onClick={() => void promptInstall()}
        className="bg-gradient-to-b from-[#A88426] to-[#8A6A1E] hover:brightness-110 text-white text-xs font-bold uppercase px-4 py-2 rounded-xl transition-all cursor-pointer shadow-[0_8px_20px_-8px_#A88426] flex items-center gap-1.5 shrink-0"
      >
        <Download className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
        Install
      </button>
    </div>
  )
}
