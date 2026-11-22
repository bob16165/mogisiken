import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import SchoolQuestionPreview from './SchoolQuestionPreview';
import type { SchoolQuestionProductionContext } from './SchoolQuestionPreview';

export default function SchoolQuestionProduction({ client }: { client?: SupabaseClient }) {
  const [context, setContext] = useState<SchoolQuestionProductionContext>();
  const [status, setStatus] = useState('ログイン状態を確認しています…');

  useEffect(() => {
    let active = true;
    let generation = 0;
    if (!client) {
      setStatus('Supabase接続設定がありません。ログイン画面から再度お試しください。');
      return () => { active = false; };
    }
    const { data: listener } = client.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT' && active) {
        generation += 1;
        setContext(undefined);
        setStatus('ログインが必要です。');
      }
    });
    const load = async () => {
      const current = ++generation;
      try {
        const { data: userData, error: userError } = await client.auth.getUser();
        if (userError) throw new Error(userError.message);
        if (!userData.user) throw new Error('ログインが必要です。');
        const { data: profile, error: profileError } = await client.from('app_users')
          .select('role, school_id, login_id').eq('id', userData.user.id).maybeSingle();
        if (profileError) throw new Error(profileError.message);
        if (!profile || !['teacher', 'student'].includes(profile.role) || !profile.school_id) {
          throw new Error('柔整学校の学生・教員のみ利用できます。');
        }
        const { data: school, error: schoolError } = await client.from('schools')
          .select('name, qualification_group').eq('id', profile.school_id).maybeSingle();
        if (schoolError) throw new Error(schoolError.message);
        const schoolName = school?.name?.trim();
        const loginId = profile.login_id?.trim() ?? '';
        if (school?.qualification_group !== 'judo' || !schoolName || (profile.role === 'student' && !loginId)) {
          throw new Error('所属学校または透かしに必要な利用者IDを確認できません。');
        }
        if (active && generation === current) {
          setContext({ client, schoolId: profile.school_id, schoolName, loginId,
            role: profile.role === 'teacher' ? 'teacher' : 'student' });
        }
      } catch (error) {
        if (active && generation === current) setStatus(`学校別教材を利用できません。${error instanceof Error ? error.message : '接続を確認してください。'}`);
      }
    };
    void load();
    return () => { active = false; generation += 1; listener.subscription.unsubscribe(); };
  }, [client]);

  if (!context) return <main className="past-question-prototype"><section className="access-panel" role="status">{status} <a href="./index.html">ログイン画面へ</a></section></main>;
  return <SchoolQuestionPreview production={context} />;
}
