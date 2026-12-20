import engine
from scene import Director

SCRIPT = "你终于回来了，我一直在等你。"
CASES = [
    ("喜悦","女儿推开家门，妈妈看到了失散十年终于平安归来的孩子。她笑着冲过去拥抱女儿。说话人是妈妈。"),
    ("悲伤","妈妈守在墓碑旁，手里捧着女儿的骨灰盒，眼泪止不住地往下掉。妈妈对着照片说出这句台词。"),
    ("愤怒","他背叛并欺骗了我，今天终于被我堵在门口。我攥紧拳头，冲他大声质问。"),
    ("害怕","房间只剩我一个人。歹徒突然推门进来，我吓得浑身发抖，声音打颤。"),
    ("平静","我是值班前台。客人进门，按例登记。我用平常的口吻告诉客人。"),
]

if __name__ == "__main__":
    director=Director()
    for expected, context in CASES:
        print(expected, director.analyze({"text": SCRIPT, "context": context}),flush=True)
