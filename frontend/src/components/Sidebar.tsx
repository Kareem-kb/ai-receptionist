import { supabase } from '../lib/supabase';
import { LayoutDashboard, Users, Calendar, LogOut } from 'lucide-react';
import { NavLink } from 'react-router-dom';

export default function Sidebar() {
  const handleLogout = async () => {
    await supabase.auth.signOut();
  };

  return (
    <div className="w-64 bg-slate-900 text-slate-300 min-h-screen flex flex-col fixed left-0 top-0">
      <div className="p-6">
        <h1 className="text-2xl font-bold text-white flex items-center gap-2">
          <div className="w-8 h-8 bg-blue-600 rounded-lg flex items-center justify-center">
            <span className="text-sm">AI</span>
          </div>
          Clinic
        </h1>
      </div>

      <nav className="flex-1 px-4 space-y-2 mt-4">
        <NavLink end to="/dashboard" className={({isActive}) => `flex items-center gap-3 px-3 py-2 rounded-md transition-colors ${isActive ? 'bg-blue-600 text-white' : 'hover:bg-slate-800'}`}>
          <LayoutDashboard size={20} />
          Overview
        </NavLink>
        <NavLink to="/dashboard/appointments" className={({isActive}) => `flex items-center gap-3 px-3 py-2 rounded-md transition-colors ${isActive ? 'bg-blue-600 text-white' : 'hover:bg-slate-800'}`}>
          <Calendar size={20} />
          Appointments
        </NavLink>
        <NavLink to="/dashboard/doctors" className={({isActive}) => `flex items-center gap-3 px-3 py-2 rounded-md transition-colors ${isActive ? 'bg-blue-600 text-white' : 'hover:bg-slate-800'}`}>
          <Users size={20} />
          Doctors
        </NavLink>
      </nav>

      <div className="p-4 border-t border-slate-800">
        <button 
          onClick={handleLogout}
          className="flex items-center gap-3 px-3 py-2 w-full text-left hover:bg-slate-800 rounded-md transition-colors text-slate-400 hover:text-white"
        >
          <LogOut size={20} />
          Log out
        </button>
      </div>
    </div>
  );
}
