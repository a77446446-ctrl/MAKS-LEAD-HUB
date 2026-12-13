'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { AlertCircle, Ban, Loader2, RefreshCw, Search, Shield, Trash2, UserCheck, Users as UsersIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

interface User {
  id: string;
  maxId: string | null;
  telegramId: string | null;
  authProvider: 'MAX' | 'TELEGRAM';
  name: string;
  role: string;
  balance: number;
  rating: number;
  createdAt: string;
  manageable: boolean;
}

function identityLabel(user: User): string {
  return `${user.authProvider}: ${user.maxId || user.telegramId || '—'}`;
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('ru-RU');
}

function RoleBadge({ role }: { role: string }) {
  const isAdmin = role.toUpperCase() === 'ADMIN';

  return (
    <div
      className={cn(
        'inline-flex items-center gap-1.5 rounded border px-2 py-1 text-[9px] font-bold uppercase tracking-wider',
        isAdmin
          ? 'border-accent/50 bg-accent/10 text-accent'
          : 'border-zinc-700 bg-zinc-800 text-zinc-400',
      )}
    >
      {isAdmin ? <Shield size={10} /> : <UserCheck size={10} />}
      {isAdmin ? 'Администратор' : 'Пользователь'}
    </div>
  );
}

export default function UsersPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [actionError, setActionError] = useState('');
  const [pendingAction, setPendingAction] = useState<string | null>(null);

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    setError('');

    try {
      const response = await fetch('/api/admin/users', { cache: 'no-store' });
      const data: unknown = await response.json();

      if (!response.ok) {
        const message = typeof data === 'object' && data !== null && 'error' in data
          ? String(data.error)
          : 'Не удалось загрузить пользователей';
        throw new Error(message);
      }

      if (!Array.isArray(data)) {
        throw new Error('Сервер вернул некорректный список пользователей');
      }

      setUsers(data as User[]);
    } catch (reason) {
      setUsers([]);
      setError(reason instanceof Error ? reason.message : 'Не удалось загрузить пользователей');
    } finally {
      setLoading(false);
    }
  }, []);

  const manageUser = useCallback(async (user: User, mode: 'delete' | 'block') => {
    if (!user.manageable || pendingAction) return;

    const confirmed = window.confirm(mode === 'block'
      ? `Полностью заблокировать ${user.name}? Пользователь больше не сможет зарегистрироваться.`
      : `Удалить ${user.name}? Активные подписки завершатся. Для возврата потребуется заново войти и принять документы.`);
    if (!confirmed) return;

    setPendingAction(`${user.id}:${mode}`);
    setActionError('');
    try {
      const response = await fetch(`/api/admin/users?userId=${encodeURIComponent(user.id)}&mode=${mode}`, {
        method: 'DELETE',
      });
      const data: unknown = await response.json();
      if (!response.ok) {
        const message = typeof data === 'object' && data !== null && 'error' in data
          ? String(data.error)
          : 'Не удалось изменить доступ пользователя';
        throw new Error(message);
      }
      setUsers((current) => current.filter((item) => item.id !== user.id));
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : 'Не удалось изменить доступ пользователя');
    } finally {
      setPendingAction(null);
    }
  }, [pendingAction]);

  useEffect(() => {
    void fetchUsers();
  }, [fetchUsers]);

  const filteredUsers = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('ru-RU');
    if (!query) return users;

    return users.filter((user) => (
      user.name.toLocaleLowerCase('ru-RU').includes(query)
      || user.maxId?.includes(query)
      || user.telegramId?.includes(query)
    ));
  }, [search, users]);

  return (
    <div className="admin-page">
      <div className="admin-page-header">
        <div className="flex flex-wrap items-center gap-3 sm:gap-4">
          <div className="bg-accent border border-zinc-700 p-2.5 text-black rounded-lg">
            <UsersIcon size={20} />
          </div>
          <h1 className="text-xs sm:text-sm font-bold tracking-widest text-white uppercase leading-none">ПОЛЬЗОВАТЕЛИ</h1>
        </div>
        <div className="relative w-full md:w-72">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-500" size={18} />
          <input
            type="search"
            placeholder="Поиск по имени или ID..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="w-full rounded-xl border border-zinc-700 bg-zinc-900 py-3.5 pl-12 pr-4 text-xs font-bold text-white shadow-sm transition-all placeholder:text-zinc-500 focus:border-accent focus:outline-none"
          />
        </div>
      </div>

      {error && (
        <div className="flex flex-col gap-4 rounded-xl border border-red-800 bg-red-950/40 p-4 text-red-200 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 shrink-0" size={20} />
            <div>
              <p className="font-bold uppercase">Не удалось открыть пользователей</p>
              <p className="mt-1 text-sm text-red-300">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void fetchUsers()}
            className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-red-700 px-4 text-xs font-bold uppercase hover:bg-red-900/50"
          >
            <RefreshCw size={16} /> Повторить
          </button>
        </div>
      )}

      {actionError && (
        <div className="flex items-center gap-3 rounded-xl border border-red-800 bg-red-950/40 p-4 text-sm font-bold text-red-200">
          <AlertCircle className="shrink-0" size={18} />
          <span>{actionError}</span>
        </div>
      )}

      {loading ? (
        <div className="flex min-h-64 items-center justify-center">
          <RefreshCw className="animate-spin text-accent" size={32} />
        </div>
      ) : (
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
          <div className="space-y-2 xl:hidden ">
            {filteredUsers.map((user) => (
              <article key={user.id} className="rounded-xl border border-zinc-700 bg-zinc-900 p-4 shadow-lg">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-accent/30 bg-accent/10 text-xs sm:text-sm font-bold text-accent">
                    {user.name.charAt(0) || '?'}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="break-words font-bold text-white">{user.name}</div>
                    <div className="mt-1 break-words text-[11px] font-bold uppercase tracking-wider text-zinc-500">{identityLabel(user)}</div>
                  </div>
                  <RoleBadge role={user.role} />
                </div>
                <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-zinc-800 pt-4 text-center">
                  <div><dt className="text-[9px] font-bold uppercase text-zinc-500">Баланс</dt><dd className="mt-1 text-xs sm:text-sm font-bold text-white">{user.balance} ₽</dd></div>
                  <div><dt className="text-[9px] font-bold uppercase text-zinc-500">Рейтинг</dt><dd className="mt-1 text-xs sm:text-sm font-bold text-white"><span className="text-accent">★</span> {user.rating.toFixed(1)}</dd></div>
                  <div><dt className="text-[9px] font-bold uppercase text-zinc-500">Регистрация</dt><dd className="mt-1 text-xs font-bold text-zinc-300">{formatDate(user.createdAt)}</dd></div>
                </dl>
                {user.manageable && (
                  <div className="mt-4 grid grid-cols-2 gap-2 border-t border-zinc-800 pt-4">
                    <button type="button" disabled={Boolean(pendingAction)} onClick={() => void manageUser(user, 'delete')} className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-zinc-700 text-[10px] font-bold uppercase text-zinc-200 hover:border-zinc-500 hover:bg-zinc-800 disabled:opacity-50">
                      {pendingAction === `${user.id}:delete` ? <Loader2 className="animate-spin" size={14} /> : <Trash2 size={14} />} Удалить
                    </button>
                    <button type="button" disabled={Boolean(pendingAction)} onClick={() => void manageUser(user, 'block')} className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-red-900 text-[10px] font-bold uppercase text-red-400 hover:bg-red-950/50 disabled:opacity-50">
                      {pendingAction === `${user.id}:block` ? <Loader2 className="animate-spin" size={14} /> : <Ban size={14} />} Полный блок
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>

          <div className="hidden xl:flex flex-col rounded-xl border border-zinc-700 bg-zinc-900 overflow-hidden shadow-lg">
            <div className="flex items-center gap-3 p-3 sm:p-4 border-b border-zinc-800 shrink-0">
               <div className="w-8 h-8 border border-zinc-700 bg-zinc-950 flex items-center justify-center text-zinc-400">
                  <UsersIcon size={14} />
               </div>
               <h3 className="font-bold text-[10px] uppercase tracking-[0.2em] text-zinc-400">СПИСОК ПОЛЬЗОВАТЕЛЕЙ</h3>
            </div>
            <div className="overflow-x-auto overflow-y-auto max-h-[400px] p-0 custom-scrollbar relative">
              <table className="w-full min-w-[860px] border-collapse text-left [overflow-wrap:normal]">
                <thead className="sticky top-0 bg-zinc-900/95 backdrop-blur z-10 shadow-sm">
                  <tr className="border-b border-zinc-800 text-[9px] font-bold uppercase tracking-[0.2em] text-zinc-400">
                    <th className="px-4 py-3 whitespace-nowrap">Пользователь</th><th className="px-3 py-3 whitespace-nowrap">Роль</th><th className="px-3 py-3 whitespace-nowrap">Баланс</th><th className="px-3 py-3 whitespace-nowrap">Рейтинг</th><th className="px-3 py-3 whitespace-nowrap">Регистрация</th><th className="px-4 py-3 text-right whitespace-nowrap">Действия</th>
                  </tr>
                </thead>
                <tbody className="text-sm bg-transparent">
                  {filteredUsers.map((user) => (
                    <tr key={user.id} className="group border-b border-zinc-800/50 transition-colors hover:bg-zinc-800/50">
                      <td className="px-4 py-3 min-w-[200px] [overflow-wrap:break-word]"><div className="font-bold text-white group-hover:text-accent">{user.name}</div><div className="mt-1 text-[10px] font-bold uppercase tracking-widest text-zinc-500">{identityLabel(user)}</div></td>
                      <td className="px-3 py-3 whitespace-nowrap"><RoleBadge role={user.role} /></td>
                      <td className="px-3 py-3 font-bold text-white whitespace-nowrap">{user.balance} ₽</td>
                      <td className="px-3 py-3 font-bold text-zinc-200 whitespace-nowrap"><span className="text-accent">★</span> {user.rating.toFixed(1)}</td>
                      <td className="px-3 py-3 text-[11px] font-bold uppercase text-zinc-400 whitespace-nowrap">{formatDate(user.createdAt)}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {user.manageable ? (
                          <div className="flex justify-end gap-2">
                            <button type="button" title="Удалить с возможностью новой регистрации" disabled={Boolean(pendingAction)} onClick={() => void manageUser(user, 'delete')} className="flex h-9 items-center gap-2 rounded-lg border border-zinc-700 px-3 text-[9px] font-bold uppercase text-zinc-300 hover:border-zinc-500 hover:bg-zinc-800 disabled:opacity-50">
                              {pendingAction === `${user.id}:delete` ? <Loader2 className="animate-spin" size={13} /> : <Trash2 size={13} />} Удалить
                            </button>
                            <button type="button" title="Удалить и навсегда запретить регистрацию" disabled={Boolean(pendingAction)} onClick={() => void manageUser(user, 'block')} className="flex h-9 items-center gap-2 rounded-lg border border-red-950 px-3 text-[9px] font-bold uppercase text-red-400 hover:bg-red-950/50 disabled:opacity-50">
                              {pendingAction === `${user.id}:block` ? <Loader2 className="animate-spin" size={13} /> : <Ban size={13} />} Блок
                            </button>
                          </div>
                        ) : (
                          <div className="text-right text-[9px] font-bold uppercase text-zinc-600">Защищён</div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {filteredUsers.length === 0 && !error && (
            <div className="rounded-xl border border-zinc-800 bg-zinc-900 py-16 text-center font-bold uppercase text-zinc-500">Пользователи не найдены</div>
          )}
        </motion.div>
      )}
    </div>
  );
}
