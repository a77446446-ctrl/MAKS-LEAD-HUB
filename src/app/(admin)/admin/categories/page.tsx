'use client';

import Link from 'next/link';
import { CategoryMediaSettings } from '@/components/CategoryMediaSettings';
import React, { useState, useEffect, useRef } from 'react';
import { 
  Plus, 
  Edit2, 
  Trash2, 
  X, 
  Save, 
  Loader2, 
  Hash, 
  MinusCircle, 
  PlusCircle,
  Tag as TagIcon,
  AlertCircle,
  Zap,
  Crown,
  ChevronDown,
  UploadCloud,
  ImageIcon
} from 'lucide-react';
import { cn } from '@/lib/utils';

interface Category {
  id: string;
  name: string;
  slug: string;
  plusKeywords: string | null;
  minusKeywords: string | null;
  paymentMode: 'LEAD' | 'SUBSCRIPTION' | 'HYBRID';
  leadPrice: number;
  subscriptionPrice: number;
  active: boolean;
  ttlMinutes: number;
  imageUrl?: string | null;
}

export default function AdminCategoriesPage() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  // Tag Inputs State
  const [plusTags, setPlusTags] = useState<string[]>([]);
  const [minusTags, setMinusTags] = useState<string[]>([]);
  const [plusInput, setPlusInput] = useState('');
  const [minusInput, setMinusInput] = useState('');

  // Form state
  const [formData, setFormData] = useState<Partial<Category>>({
    name: '',
    paymentMode: 'LEAD',
    leadPrice: 0,
    subscriptionPrice: 0,
    active: true
  });

  useEffect(() => {
    fetchCategories();
  }, []);

  const fetchCategories = async () => {
    try {
      const res = await fetch('/api/admin/category');
      const data = await res.json();
      const categories = Array.isArray(data) ? data.map(cat => ({
        ...cat,
        leadPrice: cat.leadPrice,
        subscriptionPrice: cat.subscriptionPrice
      })) : [];
      setCategories(categories);
    } catch (e) {
      console.error('Failed to fetch categories');
    } finally {
      setLoading(false);
    }
  };

  const handleEdit = (cat: Category) => {
    setEditingId(cat.id);
    setFormData(cat);
    setPlusTags(cat.plusKeywords ? cat.plusKeywords.split(',').map(s => s.trim()).filter(Boolean) : []);
    setMinusTags(cat.minusKeywords ? cat.minusKeywords.split(',').map(s => s.trim()).filter(Boolean) : []);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCancel = () => {
    setEditingId(null);
    setFormData({
      name: '',
      paymentMode: 'LEAD',
      leadPrice: 0,
      subscriptionPrice: 0,
      active: true,
      ttlMinutes: 1440,
      imageUrl: ''
    });
    setPlusTags([]);
    setMinusTags([]);
    setPlusInput('');
    setMinusInput('');
  };

  const processTags = (input: string, currentTags: string[]) => {
    // Split by comma, dot, or newline
    const newTags = input
      .split(/[,\.\n]+/)
      .map(tag => tag.trim())
      .filter(tag => tag.length > 0 && !currentTags.includes(tag));
    return [...currentTags, ...newTags];
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, type: 'plus' | 'minus') => {
    if (e.key === 'Enter' || e.key === ',' || e.key === '.') {
      e.preventDefault();
      const val = type === 'plus' ? plusInput : minusInput;
      if (!val.trim()) return;
      
      if (type === 'plus') {
        setPlusTags(processTags(val, plusTags));
        setPlusInput('');
      } else {
        setMinusTags(processTags(val, minusTags));
        setMinusInput('');
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent, type: 'plus' | 'minus') => {
    e.preventDefault();
    const pasteData = e.clipboardData.getData('text');
    if (type === 'plus') {
      setPlusTags(processTags(pasteData, plusTags));
    } else {
      setMinusTags(processTags(pasteData, minusTags));
    }
  };

  const removeTag = (index: number, type: 'plus' | 'minus') => {
    if (type === 'plus') {
      setPlusTags(plusTags.filter((_, i) => i !== index));
    } else {
      setMinusTags(minusTags.filter((_, i) => i !== index));
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    const formData = new FormData();
    formData.append('file', file);

    try {
      const res = await fetch('/api/admin/upload', {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      
      if (res.ok && data.url) {
        setFormData(prev => ({ ...prev, imageUrl: data.url }));
      } else {
        alert(data.error || 'Ошибка загрузки файла');
      }
    } catch (err) {
      console.error(err);
      alert('Ошибка при загрузке картинки');
    } finally {
      setIsUploading(false);
    }
  };

  const handleSave = async () => {
    if (!formData.name) {
      alert('Пожалуйста, введите название категории');
      return;
    }
    setSaving(true);
    
    const finalData = {
      id: editingId,
      name: formData.name,
      leadPrice: formData.leadPrice,
      subscriptionPrice: formData.subscriptionPrice,
      paymentMode: formData.paymentMode,
      active: formData.active,
      ttlMinutes: formData.ttlMinutes,
      imageUrl: formData.imageUrl,
      plusKeywords: plusTags.join(','),
      minusKeywords: minusTags.join(',')
    };

    try {
      const res = await fetch('/api/admin/category', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(finalData)
      });
      
      const result = await res.json();

      if (res.ok) {
        await fetchCategories();
        handleCancel();
      } else {
        console.error('Server error:', result);
        const detailMsg = result.details ? `\nДетали: ${result.details}` : '';
        const codeMsg = result.code ? ` (Код: ${result.code})` : '';
        alert(`Ошибка сервера: ${result.error || 'Неизвестная ошибка'}${codeMsg}${detailMsg}`);
      }
    } catch (e) {
      console.error('Network error:', e);
      alert('Ошибка сети или сервера. Проверьте консоль.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Вы уверены? Удаление категории приведет к остановке парсинга лидов для нее.')) return;
    try {
      const res = await fetch(`/api/admin/category?id=${id}`, { method: 'DELETE' });
      if (res.ok) {
        alert('Категория успешно удалена');
        await fetchCategories();
      } else {
        const data = await res.json();
        alert(`Ошибка при удалении: ${data.error || 'Неизвестная ошибка'}`);
      }
    } catch (e) {
      alert('Ошибка сети при удалении категории');
    }
  };

  if (loading) return <div className="flex items-center justify-center h-64"><Loader2 className="animate-spin text-accent" /></div>;

  return (
    <div className="admin-page">
      <div className="admin-page-header">
        <div className="flex flex-wrap items-center gap-3 sm:gap-4">
          <div className="bg-accent border border-zinc-700 p-2.5 text-black rounded-lg">
            <TagIcon size={20} />
          </div>
          <h1 className="text-xs sm:text-sm font-bold tracking-widest text-white uppercase leading-none">КАТЕГОРИИ</h1>
        </div>
      </div>

      <details className="rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-3 text-sm">
        <summary className="cursor-pointer font-bold">Как заполнить категории</summary>
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-zinc-300">
          <li>Добавьте рубрику вакансий, например «Строительство».</li>
          <li>Укажите слова-плюсы для отбора вакансий и слова-минусы для исключений. Сохраните рубрику.</li>
          <li>В блоке «Медиа из чата» выберите, для каких рубрик сохранять фото и показывать реакции.</li>
        </ol>
      </details>

      <CategoryMediaSettings categories={categories.filter(item => item.slug !== "global_pro")} fallbackName="Другое" onSaved={fetchCategories} />
      <div className="flex flex-col rounded-xl border border-zinc-700 bg-zinc-900 overflow-hidden shadow-lg">
        <div className="flex items-center gap-3 p-3 sm:p-4 border-b border-zinc-800 relative overflow-hidden">
          <div className="absolute top-0 right-0 p-4 opacity-5 pointer-events-none">
             <Zap size={64} className="text-white" />
          </div>
          <div className="w-8 h-8 border border-zinc-700 bg-zinc-950 flex items-center justify-center text-zinc-400 z-10">
            {editingId ? <Edit2 size={14} /> : <Plus size={14} />}
          </div>
          <h3 className="font-bold text-[10px] uppercase tracking-[0.2em] text-zinc-400 z-10">
            {editingId ? 'РЕДАКТИРОВАТЬ КАТЕГОРИЮ' : 'ДОБАВИТЬ НОВУЮ КАТЕГОРИЮ'}
          </h3>
        </div>
        
        <div className="space-y-4 p-3 sm:p-4">

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
           <div className="space-y-3 lg:col-span-4">
            <label className="text-[9px] font-bold text-zinc-500 uppercase tracking-widest ml-1">Название услуги (для ИИ)</label>
            <input 
              value={formData.name} 
              onChange={e => setFormData({...formData, name: e.target.value})}
              placeholder="Например: Мастер на час" 
              className="w-full bg-zinc-950 border border-zinc-700 rounded-lg py-3 px-4 text-xs sm:text-sm font-bold focus:border-accent outline-none transition-all placeholder:text-zinc-600 text-white" 
            />
          </div>

          <div className="space-y-3 lg:col-span-2">
            <label className="text-[9px] font-bold text-zinc-500 uppercase tracking-widest ml-1">
              {formData.paymentMode === 'SUBSCRIPTION' ? 'Цена подписки (₽)' : 'Цена за лид (₽)'}
            </label>
            <div className="relative">
               <input 
                 type="number"
                 value={formData.paymentMode === 'SUBSCRIPTION' ? formData.subscriptionPrice : formData.leadPrice} 
                 onChange={e => {
                   if (formData.paymentMode === 'SUBSCRIPTION') {
                     setFormData({...formData, subscriptionPrice: Number(e.target.value)});
                   } else {
                     setFormData({...formData, leadPrice: Number(e.target.value)});
                   }
                 }}
                 className="w-full bg-zinc-950 border border-zinc-700 rounded-lg py-3 px-4 text-xs sm:text-sm font-bold focus:border-accent outline-none transition-all text-white" 
               />
               <div className="absolute right-4 top-1/2 -translate-y-1/2 text-[10px] font-bold text-zinc-500 uppercase">
                  {(formData.paymentMode === 'SUBSCRIPTION' ? formData.subscriptionPrice : formData.leadPrice) === 0 ? 'БЕСПЛАТНО' : 'РУБ'}
               </div>
            </div>
          </div>

          <div className="space-y-3 lg:col-span-3">
            <label className="text-[9px] font-bold text-zinc-500 uppercase tracking-widest ml-1">Тип доступа</label>
            <div className="relative">
              <select 
                value={formData.paymentMode}
                onChange={e => setFormData({...formData, paymentMode: e.target.value as any})}
                className="w-full bg-zinc-950 border border-zinc-700 rounded-lg py-3 px-4 text-xs sm:text-sm font-bold focus:border-accent outline-none transition-all appearance-none cursor-pointer text-white"
              >
                <option value="LEAD">ПОШТУЧНО</option>
                <option value="SUBSCRIPTION">PRO (ПОДПИСКА)</option>
                <option value="HYBRID">ГИБРИД</option>
              </select>
              <div className="absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none text-zinc-500">
                 <ChevronDown size={14} />
              </div>
            </div>
          </div>

          <div className="space-y-3 lg:col-span-3">
            <label className="text-[9px] font-bold text-zinc-500 uppercase tracking-widest ml-1">Время жизни (минут)</label>
            <div className="relative">
               <input 
                 type="number"
                 value={formData.ttlMinutes || 1440} 
                 onChange={e => setFormData({...formData, ttlMinutes: Number(e.target.value)})}
                 className="w-full bg-zinc-950 border border-zinc-700 rounded-lg py-3 px-4 text-xs sm:text-sm font-bold focus:border-accent outline-none transition-all text-white" 
               />
               <div className="absolute right-4 top-1/2 -translate-y-1/2 text-[10px] font-bold text-zinc-500 uppercase">
                  МИН
               </div>
            </div>
          </div>
          
          <div className="space-y-3 lg:col-span-12">
            <label className="text-[9px] font-bold text-zinc-500 uppercase tracking-widest ml-1">Водяной знак для карточки (Опционально)</label>
            <div className="flex flex-col sm:flex-row sm:items-center gap-4">
              <input 
                type="file" 
                id="file-upload" 
                accept="image/*" 
                onChange={handleFileUpload} 
                className="hidden" 
              />
              <label 
                htmlFor="file-upload" 
                className="cursor-pointer bg-zinc-950 border border-zinc-700 hover:border-accent hover:text-accent text-zinc-400 rounded-lg px-6 py-4 flex items-center justify-center gap-3 transition-all font-bold text-xs uppercase w-full sm:w-auto shrink-0"
              >
                {isUploading ? <Loader2 size={18} className="animate-spin" /> : <UploadCloud size={18} />}
                {isUploading ? 'Загрузка...' : 'Загрузить картинку'}
              </label>

              {formData.imageUrl && (
                <div className="relative group bg-zinc-950 border border-zinc-700 rounded-lg p-2 h-16 w-16 flex items-center justify-center shrink-0">
                  <img src={formData.imageUrl} alt="preview" className="max-w-full max-h-full object-contain" />
                  <button 
                    onClick={() => setFormData(prev => ({ ...prev, imageUrl: '' }))}
                    className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full p-1 opacity-0 group-hover:opacity-100 transition-opacity"
                    title="Удалить"
                  >
                    <X size={12} />
                  </button>
                </div>
              )}
              {formData.imageUrl && (
                <span className="text-zinc-500 text-[10px] break-all flex-1">{formData.imageUrl}</span>
              )}
            </div>
          </div>
        </div>

        {editingId && <Link href={`/admin/instance?category=${encodeURIComponent(editingId)}#max-publication`}
          className="inline-block text-sm font-bold text-accent underline">
          Настроить публикацию категории в MAX
        </Link>}

        {/* TAG INPUTS */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* PLUS KEYWORDS */}
          <div className="space-y-4">
            <label className="text-[9px] font-bold text-green-500 uppercase tracking-widest ml-1 flex items-center gap-2">
              <PlusCircle size={14} /> Ключевые слова (ПЛЮС)
            </label>
            <div className="bg-zinc-950 border border-zinc-700 rounded-lg p-4 min-h-[120px] focus-within:border-green-500 transition-all flex flex-wrap gap-2 items-start content-start">
               {plusTags.map((tag, i) => (
                 <div key={i} className="flex items-center gap-1.5 bg-green-900/30 border border-green-800 text-green-400 rounded px-3 py-1.5 text-[10px] font-bold uppercase transition-all hover:bg-green-900/50 animate-in fade-in zoom-in duration-200">
                    {tag}
                    <button onClick={() => removeTag(i, 'plus')} className="hover:text-white transition-colors"><X size={10} /></button>
                 </div>
               ))}
               <input 
                 value={plusInput}
                 onChange={e => setPlusInput(e.target.value)}
                 onKeyDown={e => handleKeyDown(e, 'plus')}
                 onPaste={e => handlePaste(e, 'plus')}
                 placeholder={plusTags.length === 0 ? "установить, собрать, починить..." : ""}
                 className="w-full min-w-full bg-transparent outline-none text-xs sm:text-sm font-bold p-1 placeholder:text-zinc-600 mt-1 text-white"
               />
            </div>
          </div>

          {/* MINUS KEYWORDS */}
          <div className="space-y-4">
            <label className="text-[9px] font-bold text-red-500 uppercase tracking-widest ml-1 flex items-center gap-2">
              <MinusCircle size={14} /> Стоп-слова (МИНУС)
            </label>
            <div className="bg-zinc-950 border border-zinc-700 rounded-lg p-4 min-h-[120px] focus-within:border-red-500 transition-all flex flex-wrap gap-2 items-start content-start">
               {minusTags.map((tag, i) => (
                 <div key={i} className="flex items-center gap-1.5 bg-red-900/30 border border-red-800 text-red-400 rounded px-3 py-1.5 text-[10px] font-bold uppercase transition-all hover:bg-red-900/50 animate-in fade-in zoom-in duration-200">
                    {tag}
                    <button onClick={() => removeTag(i, 'minus')} className="hover:text-white transition-colors"><X size={10} /></button>
                 </div>
               ))}
               <input 
                 value={minusInput}
                 onChange={e => setMinusInput(e.target.value)}
                 onKeyDown={e => handleKeyDown(e, 'minus')}
                 onPaste={e => handlePaste(e, 'minus')}
                 placeholder={minusTags.length === 0 ? "знакомства, интим, резюме..." : ""}
                 className="w-full min-w-full bg-transparent outline-none text-xs sm:text-sm font-bold p-1 placeholder:text-zinc-600 mt-1 text-white"
               />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 justify-end pt-4 border-t border-zinc-700">
          {editingId && (
            <button onClick={handleCancel} className="px-4 py-3 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 rounded-lg text-[10px] font-bold uppercase tracking-[0.2em] transition-all flex items-center gap-2 text-zinc-400 hover:text-white">
              <X size={14} /> ОТМЕНИТЬ
            </button>
          )}
          <button 
            onClick={handleSave} 
            disabled={saving || !formData.name}
            className="bg-accent text-black font-bold uppercase py-4 px-10 rounded-lg border border-accent hover:bg-[#F2FF00] active:scale-95 transition-all flex items-center gap-3 disabled:opacity-50 disabled:shadow-none"
          >
            {saving ? <Loader2 className="animate-spin" size={16} /> : <Save size={16} />}
            {editingId ? 'СОХРАНИТЬ ИЗМЕНЕНИЯ' : 'СОЗДАТЬ КАТЕГОРИЮ'}
          </button>
        </div>
        </div>
      </div>

      {/* CATEGORIES LIST */}
      <div className="flex flex-col rounded-xl border border-zinc-700 bg-zinc-900 overflow-hidden shadow-lg">
        <div className="flex items-center gap-3 p-3 sm:p-4 border-b border-zinc-800">
           <div className="w-8 h-8 border border-zinc-700 bg-zinc-950 flex items-center justify-center text-zinc-400">
              <TagIcon size={14} />
           </div>
           <h3 className="font-bold text-[10px] uppercase tracking-[0.2em] text-zinc-400">СПИСОК КАТЕГОРИЙ</h3>
        </div>
        <div className="p-3 sm:p-4">
          <div className="grid grid-cols-1 gap-3">
            {categories.map((cat) => (
          <div key={cat.id} className="group relative overflow-hidden rounded-xl border border-zinc-700 bg-zinc-900 p-3 shadow-sm transition-all hover:bg-zinc-800/80">
            <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
              <div className="min-w-0 space-y-2 lg:w-1/3">
                <div className="flex items-center gap-3">
                  <h4 className="text-base font-bold uppercase tracking-tight text-white">{cat.name}</h4>
                  {cat.paymentMode === 'SUBSCRIPTION' && (
                    <div className="bg-yellow-900/30 text-yellow-500 rounded p-1 border border-yellow-800" title="PRO (Только подписка)">
                       <Crown size={14} />
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                   <div className={cn(
                      "text-[8px] font-bold px-2.5 py-1 rounded border uppercase tracking-widest",
                      cat.active ? "bg-green-900/30 text-green-400 border-green-800" : "bg-zinc-800 text-zinc-500 border-zinc-700"
                    )}>
                      {cat.active ? 'АКТИВНА' : 'ПАУЗА'}
                   </div>
                   <div className="text-[8px] font-bold px-2.5 py-1 rounded border border-zinc-700 bg-zinc-800 text-zinc-400 uppercase tracking-widest flex items-center gap-1.5">
                      <Zap size={10} /> {cat.paymentMode === 'SUBSCRIPTION' ? 'PRO' : cat.paymentMode}
                   </div>
                   <div className="text-[8px] font-bold px-2.5 py-1 rounded border border-accent/50 bg-accent/10 text-accent uppercase tracking-widest">
                      {cat.leadPrice === 0 ? 'FREE' : `${cat.leadPrice} РУБ`}
                   </div>
                   <div className="text-[8px] font-bold px-2.5 py-1 rounded border border-red-800 bg-red-900/30 text-red-400 uppercase tracking-widest flex items-center gap-1">
                      <Trash2 size={10} /> {(cat as any).ttlMinutes || 1440} МИН
                   </div>
                </div>
              </div>

              <div className="grid min-w-0 flex-1 grid-cols-1 gap-3 border-zinc-700 sm:grid-cols-2 lg:border-l lg:pl-4">
                 <div className="space-y-2">
                    <span className="text-[8px] font-bold uppercase tracking-widest text-green-500">ПЛЮС-СЛОВА:</span>
                    <div className="flex flex-wrap gap-1.5">
                       {cat.plusKeywords ? cat.plusKeywords.split(',').slice(0, 10).map((t, i) => (
                         <span key={i} className="text-[9px] font-bold text-zinc-400 bg-zinc-800 rounded border border-zinc-700 px-2 py-0.5">{t.trim()}</span>
                       )) : <span className="text-[9px] italic text-zinc-600 font-bold">Все сообщения</span>}
                       {cat.plusKeywords && cat.plusKeywords.split(',').length > 10 && <span className="text-[9px] text-zinc-600">...</span>}
                    </div>
                 </div>
                 <div className="space-y-2">
                    <span className="text-[8px] font-bold uppercase tracking-widest text-red-500">СТОП-СЛОВА:</span>
                    <div className="flex flex-wrap gap-1.5">
                       {cat.minusKeywords ? cat.minusKeywords.split(',').slice(0, 10).map((t, i) => (
                         <span key={i} className="text-[9px] font-bold text-zinc-400 bg-zinc-800 rounded border border-zinc-700 px-2 py-0.5">{t.trim()}</span>
                       )) : <span className="text-[9px] italic text-zinc-600 font-bold">Нет</span>}
                       {cat.minusKeywords && cat.minusKeywords.split(',').length > 10 && <span className="text-[9px] text-zinc-600">...</span>}
                    </div>
                 </div>
              </div>

              <div className="flex gap-3">
                <button onClick={() => handleEdit(cat)} className="w-12 h-12 flex items-center justify-center rounded-lg bg-zinc-800 border border-zinc-700 hover:bg-zinc-700 transition-all text-zinc-400 hover:text-white"><Edit2 size={18}/></button>
                <button onClick={() => handleDelete(cat.id)} className="w-12 h-12 flex items-center justify-center rounded-lg bg-zinc-800 border border-zinc-700 hover:bg-red-900/30 transition-all text-zinc-500 hover:text-red-500"><Trash2 size={18}/></button>
              </div>
            </div>
          </div>
        ))}

        {categories.length === 0 && (
          <div className="flex flex-col items-center justify-center py-32 text-zinc-600 gap-3 sm:p-4">
             <div className="bg-zinc-900 rounded-xl border border-zinc-700 p-3 sm:p-4"><AlertCircle size={28} className="text-white" /></div>
             <p className="text-[10px] font-bold uppercase tracking-[0.4em] opacity-50 text-white">Категории не настроены</p>
          </div>
        )}
          </div>
        </div>
      </div>
    </div>
  );
}
