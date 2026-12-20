import { ScreenHeader } from '../components/ui';
import { useApp } from '../context';
import { Icon } from '../icons';
import { copyToClipboard, openTelegramUrl } from '../telegram';

export function HelpScreen() {
  const { back, shop, toast } = useApp();

  const openLink = async (url: string | null, label: string) => {
    if (!url) {
      toast(`${label}: контакт не настроен.`, 'info');
      return;
    }
    if (!openTelegramUrl(url)) {
      const copied = await copyToClipboard(url);
      toast(copied ? 'Ссылка скопирована.' : 'Не удалось открыть ссылку.', copied ? 'info' : 'error');
    }
  };

  return (
    <div className="page page--nested screen">
      <ScreenHeader title="Помощь" subtitle="Правила покупки и выдачи" onBack={back} />
      <div className="content-pad stack">
        <section className="card prose">
          <div className="card-head">
            <div className="card-head__icon">
              <Icon name="bag" size={20} />
            </div>
            <div>
              <h2>Как купить аккаунт</h2>
              <p>Оплата проходит в личной переписке с продавцом</p>
            </div>
          </div>
          <ol className="prose-list">
            <li>Откройте карточку товара и нажмите «Перейти к покупке».</li>
            <li>Выберите способ оплаты: банковская карта или Telegram Stars.</li>
            <li>Нажмите «Перейти к администратору» — создастся запрос, а откроется чат с продавцом с готовым сообщением.</li>
            <li>Отправьте сообщение и оплатите покупку так, как договоритесь с продавцом.</li>
            <li>После оплаты администратор подтвердит заказ. Статус обновится в разделе «Покупки».</li>
          </ol>
          <p className="prose-note">Автоматических списаний нет. Бот не принимает платежи и не выводит средства.</p>
        </section>

        <section className="card prose">
          <div className="card-head">
            <div className="card-head__icon">
              <Icon name="key" size={20} />
            </div>
            <div>
              <h2>Автоматическая выдача</h2>
              <p>Номер и код для входа</p>
            </div>
          </div>
          <ol className="prose-list">
            <li>После подтверждения заказа бот пришлёт номер аккаунта и инструкцию.</li>
            <li>Откройте Telegram → «Добавить аккаунт», введите номер и запросите код.</li>
            <li>Вернитесь в заказ и нажмите «Я запросил код».</li>
            <li>Код придёт в чат с ботом и появится в заказе. Если у аккаунта есть облачный пароль, он придёт вместе с кодом.</li>
            <li>После входа бот напишет «Вы вошли в аккаунт, поздравляю!» и предложит оставить отзыв.</li>
          </ol>
          <p className="prose-note">
            На один заказ можно запросить код не больше 5 раз с паузой 20 секунд. Если войти не получилось за 30 минут, администратор
            получит уведомление и поможет вручную.
          </p>
        </section>

        <section className="card prose">
          <div className="card-head">
            <div className="card-head__icon">
              <Icon name="lock" size={20} />
            </div>
            <div>
              <h2>Безопасность</h2>
              <p>Коротко о важном</p>
            </div>
          </div>
          <ul className="prose-list prose-list--dots">
            <li>Никому не передавайте код входа и облачный пароль — даже если собеседник представляется продавцом или Telegram.</li>
            <li>Проверяйте статус заказа в разделе «Покупки». Если статус не изменился, напишите продавцу.</li>
            <li>Ручная выдача обсуждается с администратором в личном чате: он может прислать QR-код или архив TData.</li>
            <li>Оставить отзыв можно один раз по каждому подтверждённому заказу.</li>
          </ul>
        </section>

        <section className="card">
          <h2 className="card-title">Контакты</h2>
          <div className="stack stack--tight">
            <button type="button" className="btn btn-primary btn-block" onClick={() => void openLink(shop.sellerContactUrl, 'Продавец')}>
              <Icon name="send" size={19} /> Написать продавцу
            </button>
            {shop.sellerContactSecondaryUrl ? (
              <button type="button" className="btn btn-secondary btn-block" onClick={() => void openLink(shop.sellerContactSecondaryUrl, 'Второй контакт')}>
                <Icon name="send" size={18} /> Дополнительный контакт
              </button>
            ) : null}
            {shop.supportContactUrl && shop.supportContactUrl !== shop.sellerContactUrl ? (
              <button type="button" className="btn btn-secondary btn-block" onClick={() => void openLink(shop.supportContactUrl, 'Поддержка')}>
                <Icon name="help" size={18} /> Поддержка
              </button>
            ) : null}
            <button type="button" className="btn btn-secondary btn-block" onClick={() => void openLink(shop.reviewChannelUrl, 'Канал отзывов')}>
              <Icon name="star" size={18} /> Канал отзывов {shop.reviewChannel}
              <Icon name="external" size={16} />
            </button>
          </div>
          {!shop.sellerContactUrl ? (
            <p className="prose-note" style={{ marginTop: 12 }}>
              Контакт продавца ещё не настроен администратором. Покупка станет доступна после настройки.
            </p>
          ) : null}
        </section>
      </div>
    </div>
  );
}
