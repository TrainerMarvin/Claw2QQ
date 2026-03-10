import sys, json

payload = json.load(sys.stdin)
text = payload.get('text', '').strip()
chat_type = payload.get('chatType')
sender = payload.get('senderId')
group_id = payload.get('groupId')

prefix = f'[mock backend] from {chat_type}'
if group_id:
    prefix += f' group={group_id}'
prefix += f' user={sender}'

if not text:
    print('空消息。')
else:
    print(f"{prefix}\n你刚才说的是：{text}")
