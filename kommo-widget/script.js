define(['jquery'], function ($) {
  var CustomWidget = function () {
    var self = this;
    function hookUrl() {
      var s = self.get_settings() || {};
      return String(s.url_painel || '').trim().replace(/\/+$/, '') + '/api/kommo';
    }
    this.callbacks = {
      render: function () { return true; },
      init: function () { return true; },
      bind_actions: function () { return true; },
      settings: function () { return true; },
      onSave: function () { return true; },
      destroy: function () {},
      // Saídas do passo no Salesbot: "Responder" (há texto para enviar) e "Não responder"
      salesbotDesignerSettings: function ($body, renderRow, params) {
        return { exits: [ { code: 'success', title: 'Responder' }, { code: 'fail', title: 'Não responder' } ] };
      },
      onSalesbotDesignerSave: function (handler_code, params) {
        var data = {
          message: '{{message_text}}',
          lead_id: '{{lead.id}}',
          contact_id: '{{contact.id}}',
          nome: '{{contact.name}}'
        };
        return JSON.stringify([
          { question: [
            { handler: 'widget_request', params: { url: hookUrl(), data: data } },
            { handler: 'goto', params: { type: 'question', step: 1 } }
          ] },
          { question: [
            { handler: 'conditions', params: {
              logic: 'and',
              conditions: [ { term1: '{{json.status}}', term2: 'ok', operation: '=' } ],
              result: [ { handler: 'exits', params: { value: 'success' } } ]
            } },
            { handler: 'exits', params: { value: 'fail' } }
          ] }
        ]);
      }
    };
    return this;
  };
  return CustomWidget;
});
